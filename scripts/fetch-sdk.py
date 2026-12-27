"""Fetch a pinned LPAPI build from the vendor; never copy the demo into the app."""
import hashlib
import io
from pathlib import Path
import urllib.request
import zipfile

URL = 'https://dtcloud.d6688.cn/File/Zip/350/350198AC61F518F6943BA4F73C41A76D.zip'
NAME = 'LPAPI-2026-10-21-R.jar'
ZIP_SHA = '116bc546447d4cb2e923744e7d114d126603f81a85d9736656606b3c6810fddf'
JAR_SHA = '39c7b7eddfea8035e5cc3e12875e946dc99a73ffb02eb3222da1c46e0c078b5a'
out = Path(__file__).resolve().parents[1] / 'app' / 'libs' / NAME


def check(content, expected):
    if hashlib.sha256(content).hexdigest() != expected:
        raise SystemExit('文件校验失败，请核对官网 Android SDK V2.2.20261021。')


if out.is_file():
    check(out.read_bytes(), JAR_SHA)
else:
    with urllib.request.urlopen(URL, timeout=60) as response:
        raw = response.read(32 * 1024 * 1024)
    check(raw, ZIP_SHA)
    with zipfile.ZipFile(io.BytesIO(raw)) as package:
        sdk = package.read(NAME)
    check(sdk, JAR_SHA)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_bytes(sdk)
print(NAME, 'SHA-256 OK')
