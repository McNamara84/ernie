"""Run inside the built F-UJI image to verify its runtime without installers."""

import importlib
import importlib.util
import os
import ssl
import subprocess
import sys
import tempfile
import time
from contextlib import closing
from http.client import HTTPConnection
from pathlib import Path

import certifi
import extruct
from bs4 import BeautifulSoup
from playwright.sync_api import sync_playwright
from uritools import urisplit, uriunsplit


def users_file_contents() -> bytes | None:
    path = Path("/usr/src/app/fuji_server/config/users.py")
    return path.read_bytes() if path.exists() else None


def request_fuji(method: str, path: str) -> tuple[int, bytes]:
    with closing(HTTPConnection("127.0.0.1", 1071, timeout=2)) as connection:
        connection.request(method, path)
        response = connection.getresponse()
        return response.status, response.read()


original_users = users_file_contents()
start_command = [sys.executable, "/usr/local/bin/start-fuji.py"]
for username, password in (("", ""), ("test-user", ""), ("test-user", "test-password")):
    env = {**os.environ, "FUJI_ENABLED": "false", "FUJI_USERNAME": username, "FUJI_PASSWORD": password}
    server = subprocess.Popen(start_command, env=env)
    try:
        deadline = time.monotonic() + 10
        while True:
            try:
                health = request_fuji("GET", "/fuji/api/v1/ui/")
                break
            except ConnectionRefusedError:
                if server.poll() is not None or time.monotonic() >= deadline:
                    raise RuntimeError("Disabled F-UJI failed to start its health check")
                time.sleep(0.1)
        if health != (200, b"F-UJI disabled"):
            raise RuntimeError("Disabled F-UJI must serve the container health check")
        if request_fuji("POST", "/fuji/api/v1/evaluate")[0] != 404 or request_fuji("GET", "/")[0] != 404:
            raise RuntimeError("Disabled F-UJI must serve only its health check")
        if users_file_contents() != original_users:
            raise RuntimeError("Disabled F-UJI must leave users.py untouched")
    finally:
        server.terminate()
        server.wait(timeout=5)

for name in ("FUJI_USERNAME", "FUJI_PASSWORD"):
    for invalid in (None, "", " \t"):
        env = {**os.environ, "FUJI_ENABLED": "true", "FUJI_USERNAME": "test-user", "FUJI_PASSWORD": "test-password"}
        if invalid is None:
            del env[name]
        else:
            env[name] = invalid
        result = subprocess.run(
            start_command,
            env=env,
            capture_output=True,
            text=True,
            timeout=10,
        )
        if result.returncode != 1 or name not in result.stderr or users_file_contents() != original_users:
            raise RuntimeError(f"F-UJI must reject a missing or blank {name} before writing users.py")

# GHSA-6q48-6c7w-9gw2: the compromised CA must no longer be trusted by F-UJI.
certificate_store = ssl.create_default_context(cafile=certifi.where())
for certificate in certificate_store.get_ca_certs():
    if any(
        name == "commonName" and value == "emSign ECC Root CA - G3"
        for relative_name in certificate["subject"]
        for name, value in relative_name
    ):
        raise RuntimeError("F-UJI still trusts the compromised emSign ECC Root CA - G3")

for installer in ("pip", "ensurepip"):
    if importlib.util.find_spec(installer) is not None:
        raise RuntimeError(f"Build-only installer remains in the runtime image: {installer}")

# Exercise HTML extraction after updating the selector engine and URI library.
landing_page = """<!doctype html><html><head>
<script type="application/ld+json">
{"@context":"https://schema.org","@type":"Dataset","name":"Runtime dataset"}
</script></head><body>
<article itemscope itemtype="https://schema.org/Dataset">
<h1 itemprop="name">Runtime dataset</h1>
</article></body></html>"""
dataset_name = BeautifulSoup(landing_page, "lxml").select_one(
    'article[itemtype="https://schema.org/Dataset"] [itemprop="name"]'
)
if dataset_name is None or dataset_name.get_text() != "Runtime dataset":
    raise RuntimeError("F-UJI HTML selectors could not find dataset metadata")
metadata = extruct.extract(
    landing_page,
    base_url="https://example.test/dataset",
    syntaxes=["json-ld", "microdata"],
    uniform=True,
)
for syntax in ("json-ld", "microdata"):
    if metadata[syntax][0].get("name") != "Runtime dataset":
        raise RuntimeError(f"F-UJI could not extract {syntax} dataset metadata")
dataset_url = "https://example.test/dataset?id=123#data"
if uriunsplit(urisplit(dataset_url)) != dataset_url:
    raise RuntimeError("F-UJI URI handling changed the dataset URL")

with tempfile.TemporaryDirectory(prefix="fuji-runtime-") as log_directory:
    os.environ["TIKA_LOG_PATH"] = log_directory
    for module in ("fuji_server.controllers.fair_object_controller", "setuptools", "tika.parser"):
        importlib.import_module(module)

    subprocess.run(["java", "-version"], check=True)
    for family in ("Bitstream Charter", "Courier 10 Pitch"):
        match = subprocess.check_output(["fc-match", "--format=%{family}", family], text=True)
        if match != family:
            raise RuntimeError(f"Fontconfig resolved {family} to {match}")

    with sync_playwright() as playwright:
        with playwright.chromium.launch() as browser:
            page = browser.new_page()
            page.set_content("<title>F-UJI runtime check</title>")
            if page.title() != "F-UJI runtime check":
                raise RuntimeError("Chromium could not render the runtime check page")

print("Disabled F-UJI serves its health check. Enabled F-UJI rejects blank credentials.")
print("Metadata extraction, dependencies and Chromium work without pip or ensurepip.")
