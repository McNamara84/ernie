import os
import signal
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path


class DisabledHealthHandler(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path != "/fuji/api/v1/ui/":
            self.send_error(404)
            return
        body = b"F-UJI disabled"
        self.send_response(200)
        self.send_header("Content-Type", "text/plain; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        self.send_error(404)

    def log_message(self, *args):
        pass  # The recurring container health probe does not need an access log.


if os.environ.get("FUJI_ENABLED", "true").strip().lower() in {"false", "0", "no", "off"}:
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
    with ThreadingHTTPServer(("0.0.0.0", 1071), DisabledHealthHandler) as server:
        print("F-UJI is disabled. Serving the container health check.", flush=True)
        server.serve_forever()
    sys.exit(0)

username = os.environ.get("FUJI_USERNAME", "")
password = os.environ.get("FUJI_PASSWORD", "")
if not username.strip() or not password.strip():
    sys.exit("F-UJI requires both FUJI_USERNAME and FUJI_PASSWORD to be set and non-blank.")

config = Path("/usr/src/app/fuji_server/config")
users = {username: password}
(config / "users.py").write_text(f"fuji_users = {users!r}\n", encoding="utf-8")

log_path = os.environ.get("TIKA_LOG_PATH") or "/tmp/tika"
Path(log_path).mkdir(parents=True, exist_ok=True)
os.environ["TIKA_LOG_PATH"] = log_path
os.execl(sys.executable, sys.executable, "-m", "fuji_server", "-c", str(config / "server.ini"))
