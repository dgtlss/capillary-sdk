"""Generate real host grants and run the native reader against a disposable bundle."""
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
import buffers
import cli


class Buffers(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.project = Path(temp.name).resolve()
        self.work = self.project / "work"
        self.resources = self.project / "resources"
        for path in self.work, self.resources, self.project / "web":
            path.mkdir()
        self.source = self.project / "input"
        self.source.write_bytes(bytes(65535) + b"end")
        self.file = dict(file="input", rows=65538, columns={"item": "u8"}, windows=["main"])
        self.dynamic = dict(dynamic=True, rows=1, columns={"count": "u32"}, windows=["main"])
        self.config = {"buffers": dict(file=self.file, result=self.dynamic)}
        self.declared = {"windows": [{"id": "main"}, {"id": "guest"}]}
        cli.install_bridge(self.resources, "release")

    def install(self):
        buffers.install(self.project, self.config, self.declared, self.work, self.resources)

    def test_schema(self):
        schema = buffers.layout("aligned", dict(rows=3, windows=["main"], columns={"a": "u8", "b": "f64", "c": "i16"}))
        self.assertEqual(schema["columns"], [["a", "u8", 0], ["b", "f64", 8], ["c", "i16", 32]])
        self.assertEqual(schema["byteLength"], 38)
        buffers.validate({})
        for invalid in [[], {}, {"../": self.file}, {"x": []}, {"x": self.file, "y": dict(self.file, extra=True)}]:
            with self.assertRaises(ValueError):
                buffers.validate({"buffers": invalid})
        for changes in [dict(rows=n) for n in (0, -1, True, 3.14, 67108865)] + [
                dict(columns={}), dict(columns={"bad column": "i8"}), dict(columns={"id": "uint8"}),
                dict(columns={"id": []}), dict(dynamic=True), dict(windows=[]), dict(windows=["main", "main"]),
                dict(windows=['";']), dict(file="a/../b"), dict(file="/tmp/file"), dict(file="a:stream"),
                dict(file="nul"), dict(file="\\share"), dict(file="a/.b")]:
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                buffers.validate({"buffers": {"output": dict(self.file, **changes)}})
        with self.assertRaises(ValueError):
            buffers.validate({"buffers": {"x": self.dynamic, "y": dict(self.dynamic, rows=16777216)}})

    def test_packaging(self):
        self.file["windows"] = ["missing"]
        with self.assertRaisesRegex(ValueError, "undeclared window"):
            self.install()
        self.file["windows"] = ["main"]
        self.file["rows"] = 5
        with self.assertRaisesRegex(ValueError, "exactly 5"):
            self.install()
        self.file["file"] = "web/input"
        (self.project / "web/input").write_bytes(b"12345")
        with self.assertRaisesRegex(ValueError, "web root"):
            self.install()
        if os.name != "nt":
            self.file["file"] = "alias"
            (self.project / "alias").symlink_to(self.source)
            with self.assertRaises(cli.Problem):
                self.install()

    def test_reader(self):
        self.install()
        self.assertNotIn('"input"', (self.resources / "bridge.js").read_text())
        self.assertNotIn("input", (self.work / "buffer_config.h").read_text())
        native = ROOT / "native"
        test = ROOT / "tests/buffer.c"
        if os.name == "nt":
            if not shutil.which("cl"):
                self.skipTest("Requires Visual Studio")
            subprocess.run(["cl", "/nologo", "/std:c17", "/c", f"/I{native}", f"/I{self.work}",
                            native / "buffer.c", "/Fohost.obj"], cwd=self.project, check=True)
            subprocess.run(["cl", "/nologo", "/std:c17", "/c", f"/I{native}", test], cwd=self.project, check=True)
            subprocess.run(["cl", "/nologo", "/std:c++17", "/EHsc", "/DCAP_BUFFERS=1", "/DNOMINMAX", "/utf-8",
                            native / "windows/files.cpp", "host.obj", "buffer.obj", "/Febuffer-test.exe"],
                           cwd=self.project, check=True)
            exe = self.project / "buffer-test.exe"
        else:
            exe = self.project / "buffer-test"
            subprocess.run(["clang", "-Wall", "-Wextra", "-Werror", "-I", native, "-I", self.work, test,
                            native / "buffer.c", "-pthread", "-o", exe], check=True)
        subprocess.run([exe], cwd=self.project, check=True)


if __name__ == "__main__":
    unittest.main()
