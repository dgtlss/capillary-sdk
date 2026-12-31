"""Storage adapters for Capillary publishing. read() returns (SHA-256, write token)."""
from contextlib import closing
import hashlib
import http.client
import json
import os
from pathlib import Path
import re
import shutil
import tempfile
from urllib.parse import quote, urlsplit
import uuid


TYPES = {".xml": "application/rss+xml", ".appinstaller": "application/appinstaller",
         ".msix": "application/msix", ".zip": "application/zip", ".dmg": "application/x-apple-diskimage",
         ".delta": "application/octet-stream", ".deb": "application/vnd.debian.binary-package",
         ".packages": "text/plain; charset=utf-8"}


def digest(stream):
    checksum = hashlib.sha256()
    for chunk in iter(lambda: stream.read(1024 * 1024), b""):
        checksum.update(chunk)
    return checksum.hexdigest()


def secret(key):
    value = os.environ.get(key)
    if not value or not value.isascii() or not value.isprintable():
        raise ValueError(f"Set {key} in the publishing environment.")
    return value


def cache(path):
    return "no-cache" if path.suffix in (".xml", ".appinstaller") else "public, max-age=31536000, immutable"


class Local:
    def __init__(self, directory):
        self.root = Path(directory)

    def read(self, name):
        dest = self.root / name
        if dest.is_symlink() or (dest.exists() and not dest.is_file()):
            raise ValueError(f"Unsafe publishing destination: {dest}")
        if not dest.exists():
            return None, None
        with dest.open("rb") as stream:
            value = digest(stream)
        return value, value

    def write(self, path, token):
        self.root.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(dir=self.root) as work:
            temp = Path(work) / path.name
            shutil.copyfile(path, temp)
            if self.read(path.name)[1] != token:
                raise ValueError(f"Destination changed: {path.name}")
            dest = self.root / path.name
            if token is None:
                os.link(temp, dest)  # create only, even if another writer wins
            else:
                temp.replace(dest)


def request(host, method, url, token, *, data=None, missing=False, download=False, headers=None):
    # Do not follow redirects with a credential, or echo service errors and headers.
    fields = {"User-Agent": "Capillary", "Authorization": "Bearer " + token, **(headers or {})}
    connection = http.client.HTTPSConnection(host, timeout=120)
    try:
        if isinstance(data, Path):
            fields.update({"Content-Type": TYPES[data.suffix], "Content-Length": str(data.stat().st_size)})
            with data.open("rb") as stream:
                connection.request(method, url, stream, fields)
        else:
            fields["Content-Type"] = "application/json"
            connection.request(method, url, None if data is None else json.dumps(data).encode(), fields)
        with connection.getresponse() as response:
            if response.status == 404 and missing:
                return None
            if response.status not in (200, 201, 204):
                raise ValueError(f"{method} to {host} failed (HTTP {response.status}).")
            if download:
                checksum = digest(response)
                if response.length:
                    raise ValueError(f"Incomplete download from {host}.")
                return checksum, response.getheader("ETag")
            if method not in ("PUT", "DELETE"):
                return json.load(response)
    except http.client.HTTPException:
        raise ValueError(f"HTTPS request to {host} failed.") from None
    finally:
        connection.close()


class Custom:
    def __init__(self, directory):
        endpoint = urlsplit(directory)
        self.host = endpoint.netloc
        self.prefix = endpoint.path + "/"
        self.token = secret("CAPILLARY_PUBLISH_TOKEN")

    def read(self, name):
        result = request(self.host, "GET", self.prefix + quote(name), self.token, missing=True, download=True)
        if result is None:
            return None, None
        if not result[1] or not re.fullmatch(r'"[!#-~]*"', result[1]):
            raise ValueError("The custom endpoint must serve strong ETags.")
        return result

    def write(self, path, token):
        headers = {"If-Match": token} if token else {"If-None-Match": "*"}
        headers["Cache-Control"] = cache(path)
        request(self.host, "PUT", self.prefix + quote(path.name), self.token, data=path, headers=headers)


class Bucket:
    def __init__(self, directory, region, account):
        try:
            import boto3
            from botocore.config import Config
            from botocore.exceptions import BotoCoreError, ClientError
        except ImportError:
            raise ValueError("Install boto3 with python3 -m pip install 'boto3>=1.36' for S3 or R2.") from None
        self.errors = (BotoCoreError, ClientError)
        self.bucket = urlsplit(directory).netloc
        self.prefix = urlsplit(directory).path.strip("/")
        endpoint = f"https://{account}.r2.cloudflarestorage.com" if account else None
        try:
            # Avoid optional AWS checksum trailers on S3-compatible hosts.
            config = Config(request_checksum_calculation="when_required") if account else None
            self.client = boto3.client("s3", region_name=region, endpoint_url=endpoint,
                                       config=config,
                                       aws_access_key_id=secret("AWS_ACCESS_KEY_ID"),
                                       aws_secret_access_key=secret("AWS_SECRET_ACCESS_KEY"),
                                       aws_session_token=os.getenv("AWS_SESSION_TOKEN"))
        except self.errors:
            raise ValueError("Check publishing credentials and region.") from None

    def key(self, name):
        return dict(Bucket=self.bucket, Key=f"{self.prefix}/{name}" if self.prefix else name)

    def read(self, name):
        try:
            result = self.client.get_object(**self.key(name))
            with closing(result["Body"]) as stream:
                return digest(stream), result["ETag"]
        except self.errors as error:
            if getattr(error, "response", {}).get("Error", {}).get("Code") == "NoSuchKey":
                return None, None
            raise ValueError(f"Cannot read {name} from bucket {self.bucket}.") from None

    def write(self, path, token):
        condition = {"IfMatch": token} if token else {"IfNoneMatch": "*"}
        try:
            with path.open("rb") as stream:
                self.client.put_object(**self.key(path.name), Body=stream, ContentType=TYPES[path.suffix],
                                       CacheControl=cache(path), **condition)
        except self.errors:
            raise ValueError(f"Conditional upload of {path.name} to bucket {self.bucket} failed.") from None


class GitHub:
    """Keep one rolling release per channel. Asset IDs identify the exact files being replaced."""
    def __init__(self, repo, channel):
        self.prefix = f"/repos/{repo}/releases"
        self.token = secret("GITHUB_TOKEN")
        self.channel = channel
        self.release = self.api("GET", "/tags/" + channel, missing=True)
        if self.release and (self.release.get("immutable") or self.release.get("draft")):
            raise ValueError("Use a mutable published GitHub channel release.")

    def api(self, method, suffix, **kwargs):
        return request("api.github.com", method, self.prefix + suffix, self.token, **kwargs)

    def read(self, name):
        if self.release:
            page = 1
            while True:
                assets = self.api("GET", f"/{self.release['id']}/assets?per_page=100&page={page}")
                for asset in assets:
                    if asset["name"] == name:
                        return self.check(asset, name), asset["id"]
                if len(assets) < 100:
                    break
                page += 1
        return None, None

    @staticmethod
    def check(asset, name):
        checksum = asset.get("digest") or ""
        if asset["name"] != name or asset["state"] != "uploaded" or not re.fullmatch("sha256:[a-f0-9]{64}", checksum):
            raise ValueError(f"Missing or unverified GitHub asset: {name}")
        return checksum[7:]

    def rename(self, asset, name):
        self.api("PATCH", f"/assets/{asset}", data={"name": name})

    def write(self, path, token):
        if self.release is None:
            self.release = self.api("POST", "", data={"tag_name": self.channel, "name": self.channel,
                                                       "prerelease": self.channel != "stable", "make_latest": "false"})
        nonce = uuid.uuid4().hex
        name = path.name if token is None else f"{nonce}-next{path.suffix}"
        url = f"{self.prefix}/{self.release['id']}/assets?name={quote(name)}"
        new = request("uploads.github.com", "POST", url, self.token, data=path)
        with path.open("rb") as stream:
            if self.check(new, name) != digest(stream):
                raise ValueError(f"GitHub checksum mismatch: {name}")
        if token is not None:
            if self.read(path.name)[1] != token:
                raise ValueError(f"GitHub asset changed: {path.name}")
            self.rename(token, f"{nonce}-previous{path.suffix}")
            try:
                self.rename(new["id"], path.name)
            except (OSError, ValueError, KeyboardInterrupt):
                self.rename(token, path.name)
                raise
            self.api("DELETE", f"/assets/{token}")
