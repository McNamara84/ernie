import os
import sys
from pathlib import Path


config = Path("/usr/src/app/fuji_server/config")
users = {os.environ["FUJI_USERNAME"]: os.environ["FUJI_PASSWORD"]}
(config / "users.py").write_text(f"fuji_users = {users!r}\n", encoding="utf-8")

log_path = os.environ.get("TIKA_LOG_PATH") or "/tmp/tika"
Path(log_path).mkdir(parents=True, exist_ok=True)
os.environ["TIKA_LOG_PATH"] = log_path
os.execl(sys.executable, sys.executable, "-m", "fuji_server", "-c", str(config / "server.ini"))
