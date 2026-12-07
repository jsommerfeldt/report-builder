"""Serve the real builder on a private loopback port until the test closes stdin."""

from contextlib import ExitStack
import json
from pathlib import Path
from secrets import token_hex
import sys
from tempfile import TemporaryDirectory
from threading import Thread
from wsgiref.simple_server import make_server, WSGIRequestHandler

from itsdangerous import URLSafeTimedSerializer

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))

from report_builder.csv_snapshot import CsvSnapshot
from report_builder.library_store import ReportStore
from report_builder.paths import BUNDLED_SNAPSHOT
from server import make_app


class QuietRequests(WSGIRequestHandler):
    def log_message(self, format, *args):
        pass  # Keep the test output focused on assertions and application errors.


def serve():
    with ExitStack() as resources:
        profile = Path(resources.enter_context(TemporaryDirectory(prefix="report-builder-browser-")))
        store = ReportStore(profile / "reports")
        if sys.argv[1:] == ["snapshot"]:
            source = CsvSnapshot(BUNDLED_SNAPSHOT)
        elif sys.argv[1:] in (["postgres"], ["postgres-repair"]):
            from browser_postgres import work_hours

            source = resources.enter_context(work_hours(profile, store, drift=sys.argv[1] == "postgres-repair"))
        else:
            raise ValueError("Unknown browser fixture.")
        server = resources.enter_context(make_server("127.0.0.1", 0, None, handler_class=QuietRequests))
        key = token_hex(32)
        origin = f"http://127.0.0.1:{server.server_port}"
        server.set_app(make_app(source, store, ROOT / "ui" / "dist", key, origin=origin))
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            token = URLSafeTimedSerializer(key, salt="pilot-launch-v1").dumps("open")
            launch = profile / "browser-launch"
            launch.write_text(token, encoding="ascii")
            print(json.dumps({"origin": origin, "launchFile": str(launch)}), flush=True)
            sys.stdin.read()
        finally:
            server.shutdown()
            thread.join()


if __name__ == "__main__":
    serve()
