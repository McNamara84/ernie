#!/usr/bin/env bash
set -euo pipefail
image=${1:?Specify the candidate F-UJI image}
docker run --rm -i --network none --entrypoint python3 "$image" < scripts/check-fuji-runtime.py

# Exercise the real upstream service as well as the disabled-mode health handler.
service=$(docker run -d --network none -e FUJI_ENABLED=true -e FUJI_USERNAME=fixture -e FUJI_PASSWORD=fixture "$image")
trap 'docker rm -fv "$service" >/dev/null' EXIT
docker exec -i "$service" python3 - <<'PY'
import time
from urllib.request import urlopen

deadline = time.monotonic() + 90
while True:
    try:
        with urlopen("http://127.0.0.1:1071/fuji/api/v1/ui/", timeout=2) as response:
            if response.status != 200 or b"swagger" not in response.read().lower():
                raise RuntimeError("Expected the enabled F-UJI API documentation")
            break
    except OSError:
        if time.monotonic() >= deadline:
            raise
        time.sleep(1)
print("Enabled F-UJI serves its API documentation.")
PY

docker exec -i "$service" python3 - <<'PY'
import os
from urllib.request import urlopen
from tika import parser

result = parser.from_buffer(b"ERNIE offline document parser")
if result.get("status") != 200 or "ERNIE offline document parser" not in (result.get("content") or ""):
    raise RuntimeError("F-UJI's document parser failed to extract text offline")
with urlopen("http://127.0.0.1:9998/version", timeout=5) as response:
    if response.read().decode().strip() != "Apache Tika " + os.environ["TIKA_VERSION"]:
        raise RuntimeError("The running Tika server does not match the pinned release")
print("The bundled Java server parsed a document without network access.")
PY
