"""Read PostgreSQL through LFSQLPPRO's existing, integrated-authentication linked server."""

import base64
from contextlib import contextmanager, nullcontext, suppress
import json
import os
from decimal import Decimal
import gzip
from pathlib import Path
import re
import shutil
import subprocess
from uuid import uuid4

from psycopg import sql

from report_builder.dataset_definition import InvalidDefinition, ModelUnavailable, SearchCancelled


LINKED_DSN = "ssh-openquery://LFSQLPPRO/PPRODW"
BOOTSTRAP = (
    "$bytes = [Convert]::FromBase64String([Console]::ReadLine()); "
    "$stream = [IO.MemoryStream]::new($bytes); "
    "$gzip = [IO.Compression.GZipStream]::new($stream,[IO.Compression.CompressionMode]::Decompress); "
    "$reader = [IO.StreamReader]::new($gzip,[Text.Encoding]::UTF8); "
    "& ([ScriptBlock]::Create($reader.ReadToEnd()))"
)
PLACEHOLDER = re.compile(r"%%|%s|%\(([A-Za-z0-9_]+)\)s")
LINK_ERRORS = {
    "sql_login": "SSH reached LFSQLPPRO, but SQL Server could not open the Windows reporting connection.",
    "linked_query": "SQL Server could not complete the read through the PPRODW link.",
    "query_format": "The PPRODW link could not accept this request.",
    "response": "The PPRODW link could not package the results.",
    "read_only": "The PPRODW link could not verify the read-only reporting role.",
}

# The proof row is present even when the dataset has no rows. The lateral
# subquery depends on the guard and evaluates only after it is read-only.
ENVELOPE = """WITH rb_guard AS MATERIALIZED (
 SELECT CASE WHEN current_database() = 'pprodw_cognos' AND current_user = 'readuser' AND NOT rolsuper
   THEN pg_catalog.set_config('transaction_read_only', 'on', true) END AS flag
 FROM pg_catalog.pg_roles WHERE rolname = current_user
), rb_encoded AS (
 SELECT (pg_catalog.row_number() OVER ())::int AS rn,
   pg_catalog.encode(pg_catalog.convert_to(pg_catalog.row_to_json(q)::text,'UTF8'),'hex') AS encoded
 FROM rb_guard g CROSS JOIN LATERAL (
   SELECT body.* FROM ({query}) body WHERE g.flag = 'on' OFFSET 0
 ) q
)
SELECT 0::int AS rn, 0::int AS part, coalesce(flag,'off')::varchar(3900) AS payload FROM rb_guard
UNION ALL
SELECT rn, part, pg_catalog.substr(encoded, part * 3900 + 1, 3900)::varchar(3900)
FROM rb_encoded CROSS JOIN LATERAL pg_catalog.generate_series(0, (length(encoded)-1)/3900) part"""


def encoded_powershell(script):
    return base64.b64encode(script.encode("utf-16-le")).decode("ascii")


def server_literal(value):
    # OPENQUERY passes a varchar query through ODBC. Keep Unicode text values
    # independent of the SQL Server connection's code page.
    if isinstance(value, str):
        if "\x00" in value:
            raise InvalidDefinition("Filter values cannot contain a null character.")
        if not value.isascii():
            content = value.encode("utf-8").hex()
            return f"pg_catalog.convert_from(pg_catalog.decode('{content}','hex'),'UTF8')"
    return sql.Literal(value).as_string()


def request_tag(marker):
    return f"/* report_builder_{marker} */"


def render_select(statement, params=None, *, marker=None):
    source = statement if isinstance(statement, str) else statement.as_string()
    if not re.match(r"\s*(SELECT|WITH)\b", source, flags=re.IGNORECASE):
        raise InvalidDefinition("The PostgreSQL linked connection accepts report reads.")
    if params is not None:
        positional = iter(params) if not isinstance(params, dict) else None

        def substitute(match):
            if match[0] == "%%":
                return "%"
            key = match[1]
            return server_literal(params[key] if key else next(positional))

        source = PLACEHOLDER.sub(substitute, source)
    packet = ENVELOPE.format(query=source)
    if marker:
        prefix = "WITH rb_guard AS MATERIALIZED ("
        packet = packet.replace(prefix, f"{prefix} {request_tag(marker)}", 1)
    if not packet.isascii():
        raise InvalidDefinition("This linked connection requires ASCII source identifiers.")
    if len(packet) > 8000:
        raise InvalidDefinition("This query is too long for the linked connection. Use fewer fields or filter values.")
    return packet


def cancel_statement(marker):
    # The exact random tag is inserted near the start of this request's reads.
    # The observer itself, other database users, and untagged reads are excluded.
    return render_select("""
        SELECT pg_catalog.pg_cancel_backend(pid) AS cancelled
        FROM pg_catalog.pg_stat_activity
        WHERE pid <> pg_catalog.pg_backend_pid() AND datname = current_database()
          AND usename = current_user AND state = 'active'
          AND pg_catalog.strpos(query, %s) BETWEEN 1 AND 160
        """, (request_tag(marker),))


class LinkedRows:
    def __init__(self, rows):
        self.rows = iter(tuple(row.values()) for row in rows)

    def fetchone(self):
        return next(self.rows, None)

    def fetchall(self):
        return list(self.rows)


class LinkedSession:
    # Each statement checks this database and role in its guard. The logical
    # connection identity is the trusted SSH host and SQL Server link.
    scope = ["pprodw_cognos", "readuser", "LFSQLPPRO/PPRODW", None]

    def __init__(self, command, script, timeout, value_read=None):
        self.command = command
        self.script = script
        self.timeout = timeout
        self.value_read = value_read

    def read(self, queries, *, marker=None):
        packet = json.dumps({"queries": queries, "timeout": self.timeout,
                             "cancelQuery": cancel_statement(marker) if marker else None})
        # Send one compact input line. JSON escapes embedded line breaks, so the
        # query cannot end the PowerShell here-string.
        script = f"$reportBuilderRequest = @'\n{packet}\n'@\n{self.script}"
        payload = base64.b64encode(gzip.compress(script.encode("utf-8"), mtime=0)).decode("ascii")
        try:
            with subprocess.Popen(self.command, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                                  encoding="utf-8", errors="replace",
                                  creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0)) as process:
                try:
                    with self.value_read.watch(process.kill) if self.value_read else nullcontext():
                        output, _ = process.communicate(payload + "\n", timeout=self.timeout + 8)
                finally:
                    if process.poll() is None:
                        process.kill()
                        process.communicate()
        except SearchCancelled:
            self.stop(marker)
            raise
        except subprocess.TimeoutExpired as error:
            if b'"ready":true' in (error.stdout or b""):
                self.stop(marker)
                raise ModelUnavailable("The PPRODW read exceeded its time limit.", action="range") from None
            raise ModelUnavailable("LFSQLPPRO did not connect in time. Check your network or VPN and retry.") from None
        except OSError:
            raise ModelUnavailable("Could not start the SSH connection to LFSQLPPRO.") from None
        if process.returncode:
            raise ModelUnavailable("SSH could not reach LFSQLPPRO. Check network access and the existing SSH login.")
        try:
            packets = [json.loads(line) for line in output.splitlines() if line]
            if len(packets) == 1 and packets[0].get("error") == "sql_login":
                raise ModelUnavailable(LINK_ERRORS["sql_login"])
            ready, *results = packets
            if ready.get("ready") is not True or not results or len(results) > len(queries):
                raise ValueError
        except (AttributeError, ValueError):
            raise ModelUnavailable("LFSQLPPRO returned an unreadable response. Retry the preview.") from None
        for index in range(len(queries)):
            if index >= len(results) or not isinstance(results[index], dict):
                raise ModelUnavailable("The PPRODW link returned an incomplete result.")
            yield self.decode(results[index])

    def stop(self, marker):
        if not marker:
            return
        with suppress(ModelUnavailable):
            interrupt = LinkedSession(self.command, self.script, 3)
            next(interrupt.read([cancel_statement(marker)]))

    @staticmethod
    def decode(data):
        if error := data.get("error"):
            if error == "timeout":
                raise ModelUnavailable("The PPRODW read exceeded its time limit.", action="range")
            raise ModelUnavailable(LINK_ERRORS.get(error, "The PPRODW linked read failed."))
        try:
            return [json.loads(bytes.fromhex(row).decode("utf-8"), parse_float=Decimal)
                    for row in data["rows"]]
        except (KeyError, ValueError, TypeError):
            raise ModelUnavailable("The PPRODW linked server returned an invalid result.") from None

    def execute(self, statement, params=None):
        return next(self.execute_many(((statement, params),)))

    def execute_many(self, statements):
        marker = uuid4().hex
        queries = [render_select(statement, params, marker=marker) for statement, params in statements]
        return (LinkedRows(rows) for rows in self.read(queries, marker=marker))


@contextmanager
def read_linked_transaction(*, timeout, value_read=None):
    """Each OPENQUERY call gets its own guarded PostgreSQL statement."""
    ssh = (Path(os.environ["SystemRoot"]) / "System32" / "OpenSSH" / "ssh.exe"
           if os.name == "nt" else shutil.which("ssh"))
    script = Path(__file__).with_name("linked_reader.ps1").read_text(encoding="utf-8")
    command = [str(ssh), "-T", "-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=yes",
               "-o", "ConnectTimeout=10", "LFSQLPPRO", "powershell.exe", "-NoLogo", "-NoProfile",
               "-NonInteractive", "-EncodedCommand", encoded_powershell(BOOTSTRAP)]
    yield LinkedSession(command, script, timeout, value_read)
