import os
import sys
from pathlib import Path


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
