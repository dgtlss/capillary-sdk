"""Fetch pinned build inputs for the Windows host. No network at app runtime."""
import hashlib
import os
from pathlib import Path
import shutil
import tempfile
import urllib.request
import zipfile

WEBVIEW = "1.0.3537.50"
JSON = "3.12.0"
SDK_URL = f"https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/{WEBVIEW}/microsoft.web.webview2.{WEBVIEW}.nupkg"
SDK_HASH = "5ea526bbd728adda0da4d31219267e96460494a427e4894c4e09d9f320f4b9aa"
JSON_URL = f"https://raw.githubusercontent.com/nlohmann/json/v{JSON}/single_include/nlohmann/json.hpp"
JSON_HASH = "aaf127c04cb31c406e5b04a63f1ae89369fccde6d8fa7cdda1ed4f32dfc5de63"


def download(url, target, expected):
    with urllib.request.urlopen(url, timeout=60) as response, target.open("wb") as dest:
        shutil.copyfileobj(response, dest)
    if hashlib.sha256(target.read_bytes()).hexdigest() != expected:
        raise ValueError(f"Checksum mismatch downloading {url}")


def dependencies():
    cache = Path(os.environ.get("CAPILLARY_CACHE") or
                 Path(os.environ.get("LOCALAPPDATA", Path.home())) / "Capillary" / "Cache").resolve()
    cache.mkdir(parents=True, exist_ok=True)
    sdk, json_dir = cache / f"WebView2-{WEBVIEW}", cache / f"json-{JSON}"
    for folder, url, digest in [(sdk, SDK_URL, SDK_HASH), (json_dir, JSON_URL, JSON_HASH)]:
        if folder.is_dir():
            continue
        with tempfile.TemporaryDirectory(dir=cache) as tmp:
            unpacked = Path(tmp) / "payload"
            unpacked.mkdir()
            if folder == sdk:
                archive = Path(tmp) / "sdk.zip"
                download(url, archive, digest)
                with zipfile.ZipFile(archive) as package:
                    package.extractall(unpacked)
            else:
                download(url, unpacked / "json.hpp", digest)
            try:
                unpacked.rename(folder)
            except FileExistsError:
                if not folder.is_dir():
                    raise
    return sdk, json_dir


if __name__ == "__main__":
    print(*dependencies(), sep="\n")
