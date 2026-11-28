"""Read PostgreSQL through LFSQLPPRO's existing, integrated-authentication linked server."""

import base64
from contextlib import contextmanager
import json
import os
from decimal import Decimal
import gzip
from pathlib import Path
import re
import shutil
import subprocess

from psycopg import sql

from model import InvalidDefinition, ModelUnavailable


LINKED_DSN = "ssh-openquery://LFSQLPPRO/PPRODW"
BOOTSTRAP = (
    "$bytes = [Convert]::FromBase64String([Console]::ReadLine()); "
    "$stream = [IO.MemoryStream]::new($bytes); "
    "$gzip = [IO.Compression.GZipStream]::new($stream,[IO.Compression.CompressionMode]::Decompress); "
    "$reader = [IO.StreamReader]::new($gzip,[Text.Encoding]::UTF8); "
    "& ([ScriptBlock]::Create($reader.ReadToEnd()))"
)
PLACEHOLDER = re.compile(r"%%|%s|%\(([A-Za-z0-9_]+)\)s")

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


def render_select(statement, params=None):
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
    if not packet.isascii():
        raise InvalidDefinition("This linked connection requires ASCII source identifiers.")
    if len(packet) > 8000:
        raise InvalidDefinition("This query is too long for the linked connection. Use fewer fields or filter values.")
    return packet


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

    def __init__(self, command, script, timeout):
        self.command = command
        self.script = script
        self.timeout = timeout

    def read(self, query):
        packet = json.dumps({"query": query, "timeout": self.timeout - 8})
        # Send one compact input line. JSON escapes embedded line breaks, so the
        # query cannot end the PowerShell here-string.
        script = f"$reportBuilderRequest = @'\n{packet}\n'@\n{self.script}"
        payload = base64.b64encode(gzip.compress(script.encode("utf-8"), mtime=0)).decode("ascii")
        try:
            response = subprocess.run(self.command, input=payload + "\n",
                                      stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                                      encoding="utf-8", errors="replace", timeout=self.timeout,
                                      creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        except subprocess.TimeoutExpired:
            raise ModelUnavailable("The LFSQLPPRO read timed out. Narrow the filters or try again.") from None
        except OSError:
            raise ModelUnavailable("Could not start the SSH connection to LFSQLPPRO.") from None
        if response.returncode:
            raise ModelUnavailable("SSH could not reach LFSQLPPRO. Check network access and the existing SSH login.")
        try:
            ready, data = [json.loads(line) for line in response.stdout.splitlines() if line]
            if ready.get("ready") is not True:
                raise ValueError
        except (AttributeError, ValueError):
            raise ModelUnavailable("Could not open the LFSQLPPRO linked connection.") from None
        if error := data.get("error"):
            if error == "read_only":
                raise ModelUnavailable("The PPRODW linked session did not verify its read-only role.")
            if error == "timeout":
                raise ModelUnavailable("The PPRODW linked read timed out. Narrow the filters or try again.")
            raise ModelUnavailable(f"The PPRODW linked read failed ({error}).")
        try:
            return [json.loads(bytes.fromhex(row).decode("utf-8"), parse_float=Decimal)
                    for row in data["rows"]]
        except (KeyError, ValueError, TypeError):
            raise ModelUnavailable("The PPRODW linked server returned an invalid result.") from None

    def execute(self, statement, params=None):
        return LinkedRows(self.read(render_select(statement, params)))


@contextmanager
def read_linked_transaction(*, timeout):
    """Each OPENQUERY call gets its own guarded PostgreSQL statement."""
    ssh = (Path(os.environ["SystemRoot"]) / "System32" / "OpenSSH" / "ssh.exe"
           if os.name == "nt" else shutil.which("ssh"))
    script = Path(__file__).with_name("linked_reader.ps1").read_text(encoding="utf-8")
    command = [str(ssh), "-T", "-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=yes",
               "-o", "ConnectTimeout=10", "LFSQLPPRO", "powershell.exe", "-NoLogo", "-NoProfile",
               "-NonInteractive", "-EncodedCommand", encoded_powershell(BOOTSTRAP)]
    yield LinkedSession(command, script, timeout)
