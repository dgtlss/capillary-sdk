"""Exercise the native helper in disposable directories, without user files or models."""
import base64
import json
import os
from pathlib import Path
import shutil
import stat
import struct
import subprocess
import sys
import tempfile
import time
import unittest
import zipfile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
import cli
import servicekit

CLI = [sys.executable, ROOT / "capillary", "servicekit"]
APP = "dev.capillary.testkit"


class PolicyTests(unittest.TestCase):
    def test_rebuild_and_rollback(self):
        with tempfile.TemporaryDirectory() as tmp:
            target = Path(tmp)
            app = target / "Kit.app"
            app.mkdir()
            (app / "version").write_text("old")
            (target / servicekit.HELPER).write_text("old")
            bundle = target / "stage/Kit.app"
            bundle.mkdir(parents=True)
            (bundle / "version").write_text("new")
            helper = bundle.parent / servicekit.HELPER
            with self.assertRaises(FileNotFoundError):
                servicekit._publish(target, helper, bundle)
            self.assertEqual((app / "version").read_text(), "old")
            self.assertEqual((target / servicekit.HELPER).read_text(), "old")
            helper.write_text("new")
            servicekit._publish(target, helper, bundle)
            self.assertEqual((app / "version").read_text(), "new")
            self.assertEqual((target / servicekit.HELPER).read_text(), "new")

    def test_inspect(self):
        project = ROOT / "examples/servicekit"
        result = json.loads(subprocess.check_output([*CLI, "inspect", project, "--json"]))
        self.assertEqual(result, servicekit.report(project))
        self.assertNotIn("append", result["operations"])

    def test_grants_and_policy(self):
        with tempfile.TemporaryDirectory() as tmp:
            project = Path(tmp).resolve()
            manifest = project / "capillary.json"
            spec = project / "servicekit.json"
            manifest.write_text(json.dumps(dict(id=APP, version="1.0.0", name="Kit")))
            spec.write_text('{"operations":["index"]}')
            with self.assertRaises(cli.Problem):
                servicekit.report(project)
            shutil.copyfile(ROOT / "examples/servicekit/capillary.json", manifest)
            self.assertEqual(servicekit.report(project)["operations"], ["index"])
            for content in ('{}', '{"operations":[]}', '{"operations":["shell"]}',
                            '{"operations":["index","index"]}', '{"operations":["index"],"root":"/tmp"}',
                            '{"operations":["index"],"operations":["append"]}', '{"operations":[null]}'):
                spec.write_text(content)
                with self.assertRaises((cli.Problem, ValueError), msg=content):
                    servicekit.report(project)
            if os.name != "nt":
                spec.unlink()
                spec.symlink_to(ROOT / "examples/servicekit/servicekit.json")
                with self.assertRaises(cli.Problem):
                    servicekit.report(project)


@unittest.skipUnless(sys.platform == "darwin", "ServiceKit requires macOS")
class NativeTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.build = tempfile.TemporaryDirectory()
        cls.addClassCleanup(cls.build.cleanup)
        cls.bin = Path(cls.build.name) / "Kit.app/Contents/MacOS"
        cls.bin.mkdir(parents=True)
        cls.helper = cls.bin / servicekit.HELPER
        servicekit._compile(dict(id=APP, operations=servicekit.OPERATIONS), cls.helper, test=True)

    def setUp(self):
        fixture = tempfile.TemporaryDirectory()
        self.addCleanup(fixture.cleanup)
        self.base = Path(fixture.name).resolve()
        self.store = self.base / APP / "ServiceKit"

    def request(self, op, ok=True, **args):
        data = json.dumps(dict(op=op, **args)).encode()
        reply = subprocess.check_output([self.helper], cwd=self.base, input=data, timeout=5)
        self.assertLess(len(reply), 1048576)
        result = json.loads(reply)
        self.assertIs(result["ok"], ok, result.get("error"))
        return result

    def append(self, name, data, offset=0, ok=True):
        return self.request("append", ok, name=name, data=base64.b64encode(data).decode(), offset=offset)

    def test_real_host(self):
        (self.base / "Capillary.h").touch()
        host = self.bin / "Kit"
        subprocess.run(["clang", "-Wall", "-Werror", "-O2", "-fobjc-arc", "-mmacosx-version-min=15",
                        "-I", ROOT / "native", "-I", self.base, "-DCAP_SERVICES=1", "-DCAP_TEST=1",
                        ROOT / "tests/servicekit_host.m", "-framework", "Foundation", "-lsqlite3", "-o", host],
                       check=True)
        subprocess.run([host], cwd=self.base, timeout=15, check=True)
        self.assertEqual((self.store / "fixture").read_bytes(), b"abc")

    def test_cli_compiled_policy(self):
        project = self.base / "project"
        project.mkdir()
        for name in ("capillary.json", "servicekit.json"):
            shutil.copyfile(ROOT / "examples/servicekit" / name, project / name)
        subprocess.run([*CLI, "build", project], check=True)
        binary = project / ".capillary/servicekit" / servicekit.HELPER
        request = b'{"op":"append","name":"denied","offset":0,"data":"YWJj"}'
        result = subprocess.check_output([binary], input=request)
        self.assertEqual(json.loads(result), {"ok": False, "error": "forbidden"})
        result = subprocess.run([*CLI, "run", project], input=request, stdout=subprocess.PIPE)
        self.assertEqual(result.returncode, 1)
        self.assertEqual(json.loads(result.stdout)["error"], "forbidden")

    def test_stream(self):
        chunk = bytes(range(256)) * 1024
        for i in range(6):
            self.assertEqual(self.append("bytes", chunk, i * len(chunk))["next"], (i + 1) * len(chunk))
        offset = 0
        while True:
            reply = self.request("read", name="bytes", offset=offset)
            self.assertEqual(base64.b64decode(reply["data"]), chunk)
            self.assertIsInstance(reply["eof"], bool)
            offset = reply["next"]
            if reply["eof"]:
                break
        self.assertEqual(offset, 6 * len(chunk))
        self.assertEqual(stat.S_IMODE(self.store.stat().st_mode), 0o700)
        self.assertEqual(stat.S_IMODE((self.store / "bytes").stat().st_mode), 0o600)
        self.append("bytes", b"duplicate", 0, False)
        self.append("bytes", b"wrong offset", 1, False)
        self.append("other", chunk + b"x", 0, False)
        for length in (0, -1, 1.5, True, len(chunk) + 1):
            self.request("read", False, name="bytes", length=length)
        self.request("read", False, name="bytes", offset=offset + 1)
        self.assertEqual((self.store / "bytes").read_bytes(), chunk * 6)

    def test_malformed_or_oversized_requests(self):
        for request in (b"", b"null", b"[]", b"{", b'{"op":"index"}' + b" " * (1 << 20)):
            reply = subprocess.check_output([self.helper], cwd=self.base, input=request, timeout=5)
            self.assertEqual(json.loads(reply), {"ok": False, "error": "invalid"})
        self.request("index", False, **{"": "unexpected"})
        self.request("append", False, data="$$", name="bad", offset=0)
        self.assertEqual(self.request("index")["files"], [])

    def test_watch(self):
        revision = self.request("index")["revision"]
        self.assertNotIn("files", self.request("watch", since=revision, timeoutMs=50))
        with subprocess.Popen([self.helper], cwd=self.base, stdin=subprocess.PIPE, stdout=subprocess.PIPE) as watcher:
            watcher.stdin.write(json.dumps(dict(op="watch", since=revision, timeoutMs=1500)).encode())
            watcher.stdin.close()
            time.sleep(.15)
            self.append("new", b"test")
            watcher.wait(timeout=3)
            changed = json.loads(watcher.stdout.read())
        self.assertNotEqual(changed["revision"], revision)
        self.assertEqual(changed["files"][0]["name"], "new")
        self.assertEqual(self.request("index")["revision"], changed["revision"])
        self.request("watch", False, since=revision, timeoutMs=5000)

    def test_unsafe_files_and_quota(self):
        self.request("index", False, root="/tmp")
        self.request("shell", False, command="true")
        for name in ("../file", "/tmp/a", "dir/file", "a\\b", ".secret", "a\0b", "a" * 97, None):
            self.append(name, b"x", 0, False)
        outside = self.base / "outside"
        outside.write_bytes(b"safe")
        self.request("index")
        link = self.store / "alias"
        for create in (os.symlink, os.link):
            create(outside, link)
            self.request("read", False, name="alias")
            self.append("alias", b"more", 4, False)
            self.request("index", False)
            link.unlink()
        self.assertEqual(outside.read_bytes(), b"safe")
        with (self.store / "sparse").open("wb") as file:
            file.truncate(512 << 20)
        self.append("another", b"x", 0, False)
        (self.store / "sparse").unlink()
        self.store.chmod(0o755)
        self.request("index", False)
        self.store.rmdir()
        self.store.symlink_to(self.base)
        self.request("index", False)
        self.store.unlink()
        self.store.parent.rmdir()
        self.store.parent.symlink_to(self.base)
        self.request("index", False)
        self.assertFalse((self.base / "ServiceKit").exists())

    def test_archives(self):
        data = b"compress me" * 2000
        self.append("notes", data)
        self.append("second", b"abc")
        self.request("zip", names=["notes", "second"], output="docs.zip")
        with zipfile.ZipFile(self.store / "docs.zip") as archive:
            self.assertEqual(archive.read("notes"), data)
            self.assertLess(archive.getinfo("notes").compress_size, len(data))
            self.assertEqual(archive.read("second"), b"abc")
        self.request("extract", name="docs.zip", member="notes", output="copy")
        self.assertEqual((self.store / "copy").read_bytes(), data)
        self.request("extract", False, name="docs.zip", member="notes", output="second")
        self.assertEqual((self.store / "second").read_bytes(), b"abc")
        link = zipfile.ZipInfo("link")
        link.external_attr = (stat.S_IFLNK | 0o777) << 16
        for bad in ["../escape", "/absolute", "nested/name", "NOTES", link, "bomb"]:
            with zipfile.ZipFile(self.store / "bad.zip", "w", zipfile.ZIP_DEFLATED) as archive:
                archive.writestr("notes", b"first")
                archive.writestr(bad, b"x" * (17 << 20) if bad == "bomb" else b"../escape")
            self.request("extract", False, name="bad.zip", member="notes", output="unsafe")
            self.assertFalse((self.store / "unsafe").exists())
        self.assertFalse((self.store.parent / "escape").exists())

    def test_media(self):
        self.request("pdf.create", text="First page\n" * 55, output="report.pdf")
        self.assertTrue((self.store / "report.pdf").read_bytes().startswith(b"%PDF"))
        self.request("pdf.render", name="report.pdf", page=2, pixels=640, output="page.png")
        self.request("thumbnail", name="page.png", pixels=128, output="small.png")
        for name, size in [("page.png", 640), ("small.png", 128)]:
            image = (self.store / name).read_bytes()
            self.assertEqual(image[:8], b"\x89PNG\r\n\x1a\n")
            self.assertEqual(max(struct.unpack(">II", image[16:24])), size)
        labels = self.request("classify", name="page.png")["labels"]
        self.assertTrue(0 < len(labels) <= 5)
        self.assertTrue(all(label["label"] and 0 <= label["confidence"] <= 1 for label in labels))
        self.request("classify", False, name="page.png", model="anything")
        self.request("pdf.render", False, name="report.pdf", page=50, output="missing")
        self.request("thumbnail", False, name="report.pdf", output="invalid")
        self.request("thumbnail", False, name="page.png", output="invalid", pixels=100000)


if __name__ == "__main__":
    unittest.main()
