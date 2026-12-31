"""Portable signing workflow tests. No private keys, network or native SDK required."""
import contextlib
import hashlib
import io
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch
import zipfile

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import cli
import dmg
import distribution
import signing


class SigningTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(prefix="capillary-signing-")
        self.addCleanup(temp.cleanup)
        self.project = Path(temp.name).resolve()
        self.release = self.project / ".capillary/release"
        self.release.mkdir(parents=True)
        self.config = {"name": "My App", "id": "dev.test.sign", "version": "1.0.0"}
        (self.project / "capillary.json").write_text(json.dumps(self.config))
        (self.project / "web").mkdir()
        (self.project / "web/index.html").write_text("ready")

    def test_invalid_options_do_not_build(self):
        invalid = [
            ("macos", "--sign", "-"), ("macos", "--sign", ""),
            ("macos", "--notarize", "profile"), ("macos", "--sign", "Developer", "--machine-store"),
            ("macos", "--sign", "Developer", "--timestamp-url", "https://example.com"),
            ("macos", "--sign", "Developer", "--no-timestamp", "--notarize", "profile"),
            ("windows", "--no-timestamp"), ("windows", "--sign", "wrong"),
            ("windows", "--sign", "F"*40, "--notarize", "profile"),
            ("windows", "--sign", "F"*40, "--timestamp-url", "file:///bad"),
            ("linux", "--sign", "Developer"),
        ]
        for system, *args in invalid:
            with self.subTest(args=args), patch.object(cli, "SYSTEM", system), patch.object(cli, "build") as build, \
                 contextlib.redirect_stderr(io.StringIO()):
                self.assertEqual(cli.main(["package", *args]), 1)
                build.assert_not_called()

    def test_build_signing_is_explicit(self):
        with patch.object(cli, "SYSTEM", "windows"), patch.object(cli, "build") as build:
            self.assertEqual(cli.main(["build", str(self.project)]), 0)
            self.assertIsNone(build.call_args.kwargs["signer"])
            self.assertEqual(cli.main(["build", str(self.project), "--sign", "ab " * 20]), 0)
            signer = build.call_args.kwargs["signer"]
            self.assertEqual(signer.identity, "AB"*20)
            self.assertFalse(signer.no_timestamp)
            self.assertFalse(signer.machine_store)

    def test_windows_signs_and_verifies_both_files(self):
        dll, exe = self.project / "Capillary.dll", self.project / "My App.exe"
        dll.touch()
        exe.touch()
        run = Mock()
        options = signing.Signing("A"*40, timestamp_url="https://example.com/rfc3161", machine_store=True)
        with patch.object(shutil, "which", return_value="signtool.exe"):
            signing.sign(run, "windows", self.project, options)
            self.assertEqual(run.call_args_list[0].args, ("signtool.exe", "sign", "/fd", "SHA256",
                "/s", "My", "/sha1", "A"*40, "/sm", "/tr", options.timestamp_url, "/td", "SHA256", dll, exe))
            self.assertEqual(run.call_args_list[1].args, ("signtool.exe", "verify", "/pa", "/all", "/tw", dll, exe))
            dll.unlink()
            with self.assertRaisesRegex(ValueError, "Capillary.dll"):
                signing.verify(run, "windows", self.project)

    def windows_release(self, *flags, reject=None):
        self.calls = []
        self.extracted = []

        def compile_app(work, exe, mode, *, host_opt):
            self.host_opt = host_opt
            exe.write_bytes(b"app")
            (exe.parent / "Capillary.dll").write_bytes(b"library")

        def run(*args, **kwargs):
            self.calls.append(args)
            if args[1] in ("--capillary-describe", "run"):
                return '{"windows":[{"id":"main","page":"index.html"}]}'
            if args[1] == "sign":
                for path in args[args.index("/td") + 2:]:
                    path.write_bytes(path.read_bytes() + b"-signed")
            if args[0] == "powershell.exe":
                self.extracted = [Path(p) for p in json.loads(kwargs["env"]["CAPILLARY_SIGNED_FILES"])]
                self.assertEqual(kwargs["env"]["CAPILLARY_SIGNER"], "A"*40)
                self.assertTrue(all(p.read_bytes().endswith(b"-signed") for p in self.extracted))
            if reject in args:
                raise subprocess.CalledProcessError(1, args)

        with patch.object(Path, "home", return_value=self.project), patch.object(cli, "SYSTEM", "windows"), \
             patch.object(cli, "verify_platform"), patch.object(signing, "signtool", return_value="signtool.exe"), \
             patch.object(cli, "blood", return_value="blood"), patch.object(cli, "stage_sources"), \
             patch.object(cli, "compile_native", compile_app), patch.object(cli, "run", run), \
             contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            return cli.main(["release", str(self.project), *map(str, flags)])

    def test_windows_release_uses_profile_and_checks_every_extracted_binary(self):
        (self.project / "capillary.json").write_text(json.dumps(dict(self.config, profile="performance")))
        settings = self.project / ".config/capillary/release.json"
        settings.parent.mkdir(parents=True)
        settings.write_text(json.dumps({"sign": "aa " * 20, "machine_store": True,
                                        "timestamp_url": "https://example.org/stamp"}), encoding="utf-8-sig")
        helper, plugin, notice = [self.project / f for f in ("Worker.EXE", "Plugin.dll", "NOTICE")]
        for path in (helper, plugin, notice):
            path.write_bytes(b"extra")
        self.assertEqual(self.windows_release("--helper", helper, "--helper", plugin, "--resource", notice), 0)
        bridge, = [c for c in self.calls if c[:2] == ("blood", "build")]
        self.assertEqual(bridge[bridge.index("--opt") + 1], "3")
        self.assertEqual(self.host_opt, "/O2")
        sign, = [c for c in self.calls if c[1] == "sign"]
        self.assertIn("/sm", sign)
        self.assertEqual(sign[sign.index("/tr") + 1], "https://example.org/stamp")
        self.assertEqual(len([c for c in self.calls if c[1] == "verify" and "/tw" in c]), 2)
        self.assertFalse(any(c[0] in ("xcrun", "hdiutil", "codesign") for c in self.calls))
        expected = {"My App.exe", "Capillary.dll", helper.name, plugin.name}
        self.assertEqual({p.name for p in self.extracted}, expected)
        self.assertTrue(all(p not in sign for p in self.extracted))
        folder = self.project / ".capillary/distribution"
        archive = folder / "My App-1.0.0-windows-x64.zip"
        report = json.loads(archive.with_suffix(".json").read_text())
        self.assertEqual(report["thumbprint"], "A"*40)
        self.assertEqual(report["sha256"], {archive.name: hashlib.sha256(archive.read_bytes()).hexdigest()})
        with zipfile.ZipFile(archive) as package:
            self.assertEqual(package.read("My App/resources/NOTICE"), b"extra")
            self.assertEqual(report["binaries"], {
                name: hashlib.sha256(package.read("My App/" + name)).hexdigest() for name in expected})
        self.assertEqual(helper.read_bytes(), b"extra")
        self.assertEqual(self.windows_release("--user-store"), 0)
        self.assertNotIn("/sm", next(c for c in self.calls if c[1] == "sign"))

    def test_windows_failed_release_preserves_prior_downloads(self):
        archive = self.release / "My App-1.0.0-windows-x64.zip"
        receipt = archive.with_suffix(".json")
        archive.write_bytes(b"original")
        receipt.write_bytes(b"prior")
        for reject in ("sign", "verify", "powershell.exe"):
            with self.subTest(reject=reject):
                self.assertEqual(self.windows_release("--output-dir", self.release, "--sign", "A"*40,
                                                      reject=reject), 1)
                self.assertEqual(archive.read_bytes(), b"original")
                self.assertEqual(receipt.read_bytes(), b"prior")

    def test_windows_bad_settings_and_helpers_fail_before_signing(self):
        exe = self.project / "My App.exe"
        exe.touch()
        for flags in ((), ("--sign", "-"), ("--sign", "A"*40, "--notarize", "profile"),
                      ("--sign", "A"*40, "--background", "file.png"), ("--sign", "A"*40, "--helper", exe),
                      ("--sign", "A"*40, "--resource", exe), ("--sign", "A"*40, "--helper", "bad.txt")):
            with self.subTest(flags=flags):
                self.assertEqual(self.windows_release(*flags), 1)
                self.assertFalse(any(c[1] == "sign" for c in self.calls))
        settings = self.project / ".config/capillary/release.json"
        settings.parent.mkdir(parents=True)
        settings.write_text(json.dumps({"sign": "A"*40, "machine_store": "false"}))
        self.assertEqual(self.windows_release(), 1)
        self.assertFalse(self.calls)

    def test_extracted_zip_must_include_all_signed_helpers(self):
        bundle = self.release / "My App"
        bundle.mkdir()
        archive = self.release / "app.zip"
        with zipfile.ZipFile(archive, "w") as output:
            for name in ("Capillary.dll", "My App.exe", "Worker.exe"):
                path = bundle / name
                path.touch()
                if name != "Worker.exe":
                    output.write(path, "My App/" + name)
        with patch.object(signing, "signtool", return_value="signtool.exe"), \
             self.assertRaisesRegex(ValueError, "differ"):
            signing.verify_archive(Mock(), "windows", archive, bundle, signing.Signing("A"*40))

    def fake_tools(self, *args, **kwargs):
        # Model a stapler ticket as a file. The second extraction must contain it.
        self.calls.append(args)
        if args[0] == "ditto":
            if len(args) == 3:
                shutil.copytree(args[1], args[2])
            elif args[1] == "-x":
                with zipfile.ZipFile(args[-2]) as archive:
                    archive.extractall(args[-1])
            else:
                bundle, archive = args[-2:]
                with zipfile.ZipFile(archive, "w") as output:
                    for file in bundle.rglob("*"):
                        if file.is_file():
                            output.write(file, file.relative_to(bundle.parent))
        elif args[0:3] == ("xcrun", "notarytool", "submit"):
            self.assertEqual(args[4:], ("--keychain-profile", "profile", "--wait", "--output-format", "json"))
            if args[3].suffix == ".dmg":
                self.assertEqual(args[3].read_bytes(), b"signed")
                return json.dumps({"status": self.image_status, "id": "image-id"})
            with zipfile.ZipFile(args[3]) as package:
                self.assertNotIn("My App.app/ticket", package.namelist())
            return json.dumps({"status": self.status, "id": "submission-id"})
        elif args[0:3] == ("xcrun", "stapler", "staple"):
            if args[-1].suffix == ".dmg":
                args[-1].write_bytes(b"stapled")
            else:
                (args[-1] / "ticket").touch()
        elif args[0:3] == ("xcrun", "stapler", "validate"):
            if args[-1].suffix == ".dmg":
                self.assertEqual(args[-1].read_bytes(), b"stapled")
            else:
                self.assertTrue((args[-1] / "ticket").is_file())
        elif args[:2] == ("codesign", "--sign"):
            args[-1].write_bytes(b"signed")
        elif args[:2] == ("hdiutil", "attach"):
            shutil.copytree(self.bundled, args[-2] / self.bundled.name)
        elif args[0] == "syspolicy_check":
            self.assertIn("--json", args)
            self.assertNotIn("mounted", args[2].parts)
            return json.dumps({"output": self.policy})
        elif args[0] == "codesign" and args[1] == "--verify" and self.fail_verification:
            if (args[-1] / "ticket").exists():
                raise subprocess.CalledProcessError(1, args)
        elif args[1] in ("--capillary-describe", "run"):
            return '{"windows":[{"id":"main","page":"index.html"}]}'

    def package(self, status="Accepted", fail_verification=False, command=None):
        self.calls, self.status, self.fail_verification = [], status, fail_verification

        def compile_app(work, exe, mode, *, host_opt):
            self.host_opt = host_opt
            exe.write_bytes(b"executable")

        with patch.object(cli, "SYSTEM", "macos"), patch.object(cli, "verify_platform"), \
             patch.object(cli.platform, "machine", return_value="arm64"), \
             patch.object(cli, "blood", return_value="blood"), patch.object(cli, "stage_sources"), \
             patch("state.compact"), patch.object(cli, "compile_native", compile_app), patch.object(cli, "run", self.fake_tools), \
             contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            return cli.main(command or ["package", str(self.project), "--sign", "Developer ID Application: Example",
                             "--notarize", "profile"])

    def test_package_override_is_independent_of_notary_profile(self):
        self.assertEqual(self.package(command=["package", str(self.project), "--sign", "Developer ID",
                                               "--notarize", "profile", "--profile", "compact"]), 0)
        bridge, = [c for c in self.calls if c[:2] == ("blood", "build")]
        self.assertEqual(bridge[bridge.index("--opt") + 1], "z")
        self.assertEqual(self.host_opt, "-Oz")
        self.assertEqual(cli.config_for(self.project), self.config)

    def distribution(self, image_status="Accepted", policy=None, helper_name="worker"):
        self.image_status = image_status
        self.policy = policy or []
        helper = self.project / helper_name
        helper.write_bytes(b"native")
        notice = self.project / "NOTICE"
        notice.write_bytes(b"licenses")

        def layout(bundle, image, background):
            self.bundled = bundle
            self.assertTrue((bundle / "ticket").is_file())
            image.touch()

        with patch.object(dmg, "require_builder"), patch.object(dmg, "layout", layout), \
             patch.object(Path, "readlink", return_value=Path("/Applications")):
            return self.package(command=["release", str(self.project), "--sign", "Developer ID",
                "--notarize", "profile", "--helper", str(helper), "--resource", str(notice)])

    def test_distribution_signs_inside_out_and_checks_both_tickets(self):
        self.assertEqual(self.distribution(), 0)
        signed = [args[-1].suffix for args in self.calls if "Developer ID" in args]
        self.assertEqual(signed, ["", ".app", ".dmg"])
        submissions = [args[3].suffix for args in self.calls if args[:3] == ("xcrun", "notarytool", "submit")]
        self.assertEqual(submissions, [".zip", ".dmg"])
        self.assertEqual([args[3] for args in self.calls if args[0] == "spctl"], ["execute", "open", "execute"])
        folder = self.project / ".capillary/distribution"
        receipt = json.loads(next(folder.glob("*.json")).read_text())
        self.assertEqual(receipt["submissions"], {"app": "submission-id", "dmg": "image-id"})
        expected = {file.name: hashlib.sha256(file.read_bytes()).hexdigest()
                    for file in folder.iterdir() if file.suffix in (".zip", ".dmg")}
        self.assertEqual(receipt["sha256"], expected)
        with zipfile.ZipFile(next(folder.glob("*.zip"))) as archive:
            self.assertEqual(archive.read("My App.app/Contents/MacOS/worker"), b"native")
            self.assertEqual(archive.read("My App.app/Contents/Resources/NOTICE"), b"licenses")
            self.assertIn("My App.app/ticket", archive.namelist())

    def test_failed_image_or_policy_check_preserves_release(self):
        folder = self.project / ".capillary/distribution"
        folder.mkdir()
        old = [folder / ("My App-1.0.0-macos-arm64." + ext) for ext in ("zip", "dmg", "json")]
        for file in old:
            file.write_bytes(b"prior")
        for kwargs in ({"image_status": "Invalid"}, {"policy": [{"SyspolicyCheckErrorLevel": "Fatal"}]}):
            with self.subTest(kwargs=kwargs):
                self.assertEqual(self.distribution(**kwargs), 1)
                self.assertEqual(set(folder.iterdir()), set(old))
                self.assertTrue(all(file.read_bytes() == b"prior" for file in old))

    def test_conflicting_helper_never_submits(self):
        self.assertEqual(self.distribution(helper_name="My App"), 1)
        self.assertFalse(any("notarytool" in args for args in self.calls))

    def test_config_only_applies_to_explicit_mac_release(self):
        with patch.object(Path, "home", return_value=self.project), patch.object(cli, "build") as build, \
             patch.object(dmg, "require_builder"), contextlib.redirect_stderr(io.StringIO()):
            with patch.object(cli, "SYSTEM", "macos"):
                self.assertEqual(cli.main(["release", str(self.project)]), 1)
                build.assert_not_called()
                defaults = self.project / ".config/capillary/release.json"
                defaults.parent.mkdir(parents=True)
                defaults.write_text(json.dumps({"sign": "Developer ID", "notarize": "profile"}))
                self.assertEqual(cli.main(["package"]), 0)
                self.assertIsNone(build.call_args.kwargs["signer"])
                self.assertEqual(cli.main(["release", str(self.project), "--notarize", "other"]), 0)
                self.assertEqual(build.call_args.kwargs["signer"], signing.Signing("Developer ID", notarize="other"))
            for platform in ("windows", "linux"):
                with patch.object(cli, "SYSTEM", platform):
                    self.assertEqual(cli.main(["release", str(self.project)]), 1)

    def test_publish_rolls_back_files_on_rename_failure(self):
        files = []
        for ext in ("zip", "dmg", "json"):
            source, dest = self.project / ext, self.release / ext
            source.write_bytes(b"new")
            dest.write_bytes(b"old")
            files.append((source, dest))
        files[-1][0].unlink()
        with self.assertRaises(OSError):
            distribution.publish(files)
        self.assertTrue(all(dest.read_bytes() == b"old" for _, dest in files))

    def test_notarized_zip_is_rebuilt_and_checked(self):
        self.assertEqual(self.package(), 0)
        sign, = [args for args in self.calls if "Developer ID Application: Example" in args]
        self.assertIn("--timestamp", sign)
        self.assertIn("runtime", sign)
        validations = [args[-1] for args in self.calls if args[:3] == ("xcrun", "stapler", "validate")]
        self.assertEqual(len(set(validations)), 2)
        with zipfile.ZipFile(next(self.release.glob("*.zip"))) as package:
            self.assertIn("My App.app/ticket", package.namelist())

    def test_notary_or_extraction_failure_keeps_previous_application_and_archive(self):
        old = self.release / "My App.app"
        old.mkdir()
        (old / "prior").touch()
        archive = self.release / "My App-1.0.0-macos-arm64.zip"
        archive.write_bytes(b"prior")
        for status in ("Invalid", "In Progress", "Accepted"):
            with self.subTest(status=status):
                self.assertEqual(self.package(status, fail_verification=True), 1)
                self.assertTrue((old / "prior").exists())
                self.assertEqual(archive.read_bytes(), b"prior")
                if status != "Accepted":
                    self.assertFalse(any("staple" in args for args in self.calls))


if __name__ == "__main__":
    unittest.main()
