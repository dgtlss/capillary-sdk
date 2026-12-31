"""Offline installer tests. Real AppImage, universal DMG and Windows install tests are opt-in."""
import argparse
import json
import os
from pathlib import Path
import shutil
import sys
import tempfile
import time
import unittest
from unittest.mock import patch
import uuid

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))

import cli
import installers
import signing


def parse(*args):
    parser = argparse.ArgumentParser()
    installers.commands(parser.add_subparsers())
    return parser.parse_args(["installer", *map(str, args)])


class InstallerTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(prefix="installer test ")
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        self.project = self.root / "Test App"
        self.config = {"name": self.project.name, "version": "0.1.0", "id": "dev.example.probe"}

    def test_format_and_signing_guards(self):
        with patch.object(cli, "SYSTEM", "linux"), patch("platform.machine", return_value="aarch64"):
            for args, message in [
                (["--format", "nsis"], "requires windows"),
                (["--format", "universal"], "requires macos"),
                (["--format", "deb", "--runtime", "file"], "requires --format appimage"),
                (["--format", "deb", "--maintainer", "Test\nPost: injected <x@y>"], "maintainer"),
                (["--format", "appimage"], "runtime"),
                (["--format", "appimage", "--verify-intel"], "requires --format universal"),
            ]:
                with self.subTest(args=args), self.assertRaisesRegex(ValueError, message):
                    installers.validate(parse(*args), self.config)
            with self.assertRaisesRegex(ValueError, "macOS and Windows"):
                signing.options(parse("--format", "deb", "--sign", "test"), "linux")
        self.assertIsNone(signing.options(parse("--format", "nsis"), "windows"))

    def test_bad_runtime(self):
        runtime = self.root / "runtime"
        with patch("platform.machine", return_value="x86_64"):
            for data in (b"bogus", b"\x7fELF\x02\x01\x01\x00AI\x02" + bytes(53)):
                runtime.write_bytes(data)
                with self.assertRaisesRegex(ValueError, "type 2"):
                    installers.runtime_size(runtime)
            runtime.write_bytes(data[:18] + b"\x3e\x00" + data[20:])
            with self.assertRaisesRegex(ValueError, "standalone"):
                installers.runtime_size(runtime)

    @patch.object(cli, "SYSTEM", "macos")
    @patch.object(cli, "blood", return_value="blood")
    def test_universal_recompiles_both_slices_and_host_with_project_profile(self, blood):
        def run(*args, **kwargs):
            if args[:2] == ("lipo", "-archs"):
                folder = args[2].parent.name
                return folder if folder in ("arm64", "x86_64") else "arm64 x86_64"
            if "run" in args or "--capillary-describe" in args:
                return '{"windows":[]}'

        for renderer in ("web", "native"):
            stage = self.root / renderer
            bundle = stage / "Test App.app"
            (bundle / "Contents").mkdir(parents=True)
            config = dict(self.config, renderer=renderer, profile="performance")
            with self.subTest(renderer=renderer), patch.object(cli, "run", side_effect=run) as runner:
                installers.universal(bundle, cli.DEFAULT, config, stage, None, False)
                calls = [call.args for call in runner.call_args_list]
                slices = [args for args in calls if args[:2] == ("blood", "build")]
                self.assertEqual([(args[args.index("--target") + 1], args[args.index("--opt") + 1]) for args in slices],
                                 [("macos-arm64", "3"), ("macos-x64", "3")])
                host, = [args for args in calls if args[0] == "clang"]
                self.assertIn("-O3", host)

    def test_failed_build_preserves_previous_download(self):
        self.project.mkdir()
        (self.project / "capillary.json").write_text(json.dumps(self.config))
        args = parse(self.project, "--format", "nsis", "--output-dir", self.root)
        dest = self.root / "previous.exe"
        dest.write_bytes(b"previous")
        with patch.object(installers, "validate", return_value=dest.name), \
                patch.object(cli, "build", side_effect=ValueError("failed")), self.assertRaisesRegex(ValueError, "failed"):
            args.installer_action(args)
        self.assertEqual(b"previous", dest.read_bytes())
        self.assertFalse(list(self.root.glob(".installer-*")))

    def test_nsis_rejects_preprocessor_expansion(self):
        self.project.mkdir()
        (self.project / "${ENV}.txt").touch()
        with self.assertRaisesRegex(ValueError, "NSIS filename"):
            installers.nsis(self.project, self.config, self.root, self.root / "output.exe", None)

    def test_signtool_verification_required(self):
        signer = signing.Signing("A" * 40, no_timestamp=True)
        with patch.object(signing, "signtool", return_value="signtool.exe"), patch.object(cli, "run") as run:
            installers.sign_executable(self.project, signer)
        self.assertEqual([call.args[1] for call in run.call_args_list], ["sign", "verify"])
        self.assertIn("/sha1", run.call_args_list[0].args)
        self.assertNotIn("/tr", run.call_args_list[0].args)
        self.assertIn("/pa", run.call_args_list[1].args)

    @unittest.skipUnless(shutil.which("makensis"), "needs NSIS 3")
    def test_compile_nsis(self):
        self.project.mkdir()
        (self.project / "Test App.exe").write_bytes(b"test")
        (self.project / "Capillary.dll").write_bytes(b"dll")
        web = self.project / "resources/web"
        web.mkdir(parents=True)
        (web / "café.html").write_bytes(b"hello")
        output = self.root / "output.exe"
        installers.nsis(self.project, self.config, self.root, output, None)
        self.assertEqual(output.read_bytes()[:2], b"MZ")
        if shutil.which("7z"):
            extracted = self.root / "extracted"
            cli.run("7z", "x", output, "-o" + str(extracted), capture=True)
            self.assertEqual((extracted / "resources/web/café.html").read_bytes(), b"hello")
            self.assertTrue((extracted / "Uninstall.exe").is_file())

    def build(self, kind, *args, template="counter"):
        self.app_id = "dev.example.test" + uuid.uuid4().hex
        cli.run(sys.executable, ROOT / "capillary", "new", self.project, "--id", self.app_id, "--template", template)
        cli.run(sys.executable, ROOT / "capillary", "installer", self.project, "--format", kind, *args)
        self.assertFalse((self.project / ".capillary/release").exists())
        artifact, = (self.project / ".capillary/installers").iterdir()
        return artifact

    def describe(self, *args):
        data = json.loads(cli.run(*args, "--capillary-describe", capture=True, timeout=30))
        self.assertEqual(data["windows"][0]["title"], self.project.name)

    @unittest.skipUnless(cli.SYSTEM == "linux" and shutil.which("dpkg-deb") and shutil.which("blood"),
                         "needs Linux SDK and dpkg-deb")
    def test_debian(self):
        deb = self.build("deb", "--maintainer", "Tester <test@example.org>")
        self.assertEqual(cli.run("dpkg-deb", "-f", deb, "Package", capture=True).strip(), self.app_id)
        self.assertIn("libwebkit2gtk-4.1-0", cli.run("dpkg-deb", "-f", deb, "Depends", capture=True))
        tree = self.root / "unpacked"
        cli.run("dpkg-deb", "-x", deb, tree)
        self.describe(tree / "usr/bin" / self.app_id)
        desktop = tree / "usr/share/applications" / (self.app_id + ".desktop")
        self.assertIn("Exec=" + self.app_id, desktop.read_text())

    @unittest.skipUnless(cli.SYSTEM == "linux" and shutil.which("dpkg-deb") and shutil.which("blood"),
                         "needs Linux SDK and dpkg-deb")
    def test_native_debian(self):
        deb = self.build("deb", "--maintainer", "Tester <test@example.org>", template="plain")
        deps = cli.run("dpkg-deb", "-f", deb, "Depends", capture=True)
        self.assertNotIn("webkit", deps)
        self.assertIn("libgtk", deps)

    @unittest.skipUnless(cli.SYSTEM == "linux" and os.environ.get("CAPILLARY_APPIMAGE_RUNTIME"),
                         "set CAPILLARY_APPIMAGE_RUNTIME to a trusted runtime on Linux")
    def test_appimage(self):
        image = self.build("appimage", "--runtime", os.environ["CAPILLARY_APPIMAGE_RUNTIME"])
        self.assertTrue(os.access(image, os.X_OK))
        self.describe(image, "--appimage-extract-and-run")

    @unittest.skipUnless(cli.SYSTEM == "macos" and os.environ.get("CAPILLARY_TEST_UNIVERSAL") == "1",
                         "set CAPILLARY_TEST_UNIVERSAL=1 on a Mac with Rosetta and dmgbuild")
    def test_universal(self):
        image = self.build("universal", "--verify-intel")
        mounted = self.root / "mounted"
        mounted.mkdir()
        cli.run("hdiutil", "attach", "-readonly", "-nobrowse", "-noautoopen", "-mountpoint", mounted, image)
        try:
            bundle = mounted / "Test App.app"
            cli.run("codesign", "--verify", "--deep", "--strict", "--all-architectures", bundle)
            exe = bundle / "Contents/MacOS/Test App"
            for path in (exe, bundle / "Contents/Frameworks/libCapillary.dylib"):
                self.assertEqual(set(cli.run("lipo", "-archs", path, capture=True).split()), {"arm64", "x86_64"})
            for arch in ("-arm64", "-x86_64"):
                self.describe("arch", arch, exe)
        finally:
            cli.run("hdiutil", "detach", mounted)

    @unittest.skipUnless(cli.SYSTEM == "windows" and os.environ.get("CAPILLARY_INSTALLER_TEST_CERT"),
                         "only on disposable Windows CI with a temporary certificate")
    def test_signed_windows_install(self):
        import winreg
        self.assertEqual(os.environ.get("RUNNER_ENVIRONMENT"), "github-hosted")
        thumbprint = os.environ["CAPILLARY_INSTALLER_TEST_CERT"]
        installer = self.build("nsis", "--sign", thumbprint, "--no-timestamp")
        directory = Path(os.environ["LOCALAPPDATA"]) / "Programs" / self.app_id
        shortcut = Path(os.environ["APPDATA"]) / "Microsoft/Windows/Start Menu/Programs" / self.app_id / "Test App.lnk"
        registry = "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\" + self.app_id
        self.assertFalse(directory.exists())
        cli.run(installer, "/S", timeout=60)
        uninstall = directory / "Uninstall.exe"
        try:
            self.assertTrue(shortcut.is_file())
            with winreg.OpenKey(winreg.HKEY_CURRENT_USER, registry) as key:
                self.assertEqual(winreg.QueryValueEx(key, "DisplayVersion")[0], "0.1.0")
            files = [installer, uninstall, directory / "Test App.exe", directory / "Capillary.dll"]
            for path in files:
                cli.run(signing.signtool(), "verify", "/pa", "/all", path)
                actual = cli.run("powershell.exe", "-NoProfile", "-NonInteractive", "-Command",
                                 "(Get-AuthenticodeSignature -LiteralPath $env:CAP_PATH).SignerCertificate.Thumbprint",
                                 env=dict(os.environ, CAP_PATH=str(path)), capture=True)
                self.assertEqual(actual.strip().upper(), thumbprint.upper())
            self.describe(directory / "Test App.exe")
        finally:
            cli.run(uninstall, "/S", timeout=60)
            deadline = time.monotonic() + 30
            while directory.exists() and time.monotonic() < deadline:
                time.sleep(0.2)
        self.assertFalse(directory.exists())
        self.assertFalse(shortcut.exists())
        with self.assertRaises(FileNotFoundError):
            winreg.OpenKey(winreg.HKEY_CURRENT_USER, registry)


if __name__ == "__main__":
    unittest.main()
