#!/usr/bin/env bash
set -euo pipefail
image=${1:?Specify the F-UJI runtime image}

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
import io
import zipfile

from fuji_server.helper.mime_helper import identify_content_types
from s_uji import SignatureUpdater

if SignatureUpdater.missing():
    raise RuntimeError(f"The image lacks signature files: {SignatureUpdater.missing()}")

document = io.BytesIO()
with zipfile.ZipFile(document, "w") as archive:
    archive.writestr(
        "[Content_Types].xml",
        '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        '<Override PartName="/word/document.xml" ContentType='
        '"application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    )
    archive.writestr("word/document.xml", "<document/>")
samples = {
    "application/pdf": b"%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF\n",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": document.getvalue(),
}
for expected, content in samples.items():
    detected = identify_content_types(content)
    if not detected or detected[0] != expected:
        raise RuntimeError(f"F-UJI identified {detected} instead of {expected}")
print("F-UJI identified data files with its bundled signatures and without network access.")
PY
