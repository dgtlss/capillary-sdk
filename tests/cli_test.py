"""Run with python3 -m unittest discover -s tests -p '*_test.py'."""
import argparse
import contextlib
import io
import json
import os
import shutil
import struct
import subprocess
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import cli


def link_directory(path, target):
    if os.name == "nt":
        # Junctions don't require Developer Mode or elevated symlink privileges.
        subprocess.run(["cmd.exe", "/d", "/c", "mklink", "/J", path, target],
                       check=True, stdout=subprocess.DEVNULL)
    else:
        path.symlink_to(target)


def unlink_directory(path):
    if os.name == "nt":
        path.rmdir()
    else:
        path.unlink()


class ProjectTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(prefix="capillary-cli-")
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        self.web = self.root / "web"
        self.web.mkdir()
        self.config = {"name": "Probe", "id": "local.test.probe", "version": "1.0.0"}

    def test_manifest(self):
        for key, value in [("id", "bad/name"), ("name", ".."), ("version", "1"),
                           ("frontend", "/tmp"), ("frontend", "web/../src"), ("icon", "../icon.icns")]:
            with self.subTest(value=value), self.assertRaises(cli.Problem):
                cli.validate({**self.config, key: value})

    def test_profile_validation_and_editor_schema(self):
        schema = json.loads((cli.ROOT / "vscode/manifest.schema.json").read_text(encoding="utf-8"))
        profile = schema["properties"]["profile"]
        self.assertEqual(profile["type"], "string")
        self.assertEqual(profile["enum"], list(cli.PROFILES))
        self.assertEqual(profile["default"], cli.DEFAULT_PROFILE)
        for name in profile["enum"]:
            cli.validate(dict(self.config, profile=name))
        for value in (None, True, 2, [], {}, "", "fast", "Compact", "s"):
            with self.subTest(value=value), self.assertRaisesRegex(cli.Problem, "profile.*compact.*balanced.*performance"):
                cli.validate(dict(self.config, profile=value))
        with patch.object(cli, "build") as build, contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
            cli.main(["build", "--profile", "fast"])
        build.assert_not_called()

    @patch.object(cli, "SYSTEM", "linux")
    def test_release_profile_override_and_nonrelease_modes(self):
        manifest = self.root / "capillary.json"
        (self.root / "core").mkdir()
        shutil.copyfile(cli.ROOT / "core/state.blood", self.root / "core/state.blood")
        manifest.write_text(json.dumps(dict(self.config, profile="performance")))
        (self.web / "index.html").write_text("ready")
        calls = []

        def run(*args, **kwargs):
            if args[0] == "blood" and args[1] == "build":
                calls.append(args[args.index("--opt") + 1])
            elif args[0] == "clang":
                calls.append(args[1])
                args[-1].touch()
            elif args[0] == "pkg-config":
                return ""
            elif args[1] in ("run", "--capillary-describe"):
                return '{"windows":[{"id":"main","page":"index.html","commands":[],"permissions":[]}]}'

        with patch.object(cli, "stage_sources", return_value=self.root), patch.object(cli, "verify_platform"), \
             patch.object(cli, "blood", return_value="blood"), patch.object(cli, "run", run), \
             patch.object(cli.native_cache, "objects", return_value=None), contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(cli.main(["build", str(self.root), "--profile", "compact"]), 0)
            self.assertIn("STATE_PATCHES: bool = false", (self.root / "core/state.blood").read_text())
            self.assertEqual(cli.main(["build", str(self.root)]), 0)
            cli.build(self.root, "dev")
            cli.build(self.root, "smoke")
            self.assertEqual(calls, ["z", "-Oz", "3", "-O3", "1", "-O2", "s", "-O2"])
            self.assertEqual(cli.config_for(self.root)["profile"], "performance")

    @patch.object(cli, "SYSTEM", "macos")
    def test_small_objc_stubs_only_for_compact_arm64(self):
        for arch, opt, bridge, expected in [
            ("arm64", "-Oz", None, True),
            ("arm64", "-Os", None, False),
            ("x86_64", "-Oz", None, False),
            ("arm64", "-Oz", self.root / "libCapillary.dylib", False),
        ]:
            with self.subTest(arch=arch, opt=opt, bridge=bridge), \
                 patch.object(cli.platform, "machine", return_value=arch), \
                 patch.object(cli.native_cache, "objects", return_value=None), patch.object(cli, "run") as run:
                cli.compile_native(self.root, self.root / "Probe", "release", host_opt=opt, shared_bridge=bridge)
                self.assertEqual("-Wl,-objc_stubs_small" in run.call_args_list[0].args, expected)

    @patch.object(cli, "SYSTEM", "windows")
    def test_windows_paths_reject_devices_streams_and_aliases(self):
        for key, value in [("name", "aux"), ("name", "COM1"), ("id", "con.example"), ("icon", "NUL.png"),
                           ("frontend", "C:outside"), ("frontend", "C:/site"),
                           ("frontend", "web/dir./page"), ("frontend", "web/dir "),
                           ("packages", ["a/b:stream"]), ("packages", ["lib", "LIB"]),
                           ("packages", ["shared/COM².txt"]), ("packages", ["bad|dir"]),
                           ("frontend", "COM0"), ("frontend", "icons/CLOCK$.txt")]:
            with self.subTest(key=key, value=value), self.assertRaises(cli.Problem):
                cli.validate({**self.config, key: value})
        self.assertTrue(cli.relative_path("icons/São Paulo/CONtrast.png"))

    @patch.object(cli, "SYSTEM", "windows")
    def test_windows_blood_install_location_and_override(self):
        installed = self.root / "Programs/Blood/bin/blood.exe"
        installed.parent.mkdir(parents=True)
        override = self.root / "custom compiler.exe"
        for path in (installed, override):
            path.touch(mode=0o755)
        with patch.dict(os.environ, LOCALAPPDATA=str(self.root), BLOOD=""), patch.object(shutil, "which", return_value=None):
            self.assertEqual(cli.blood(), str(installed))
            os.environ["BLOOD"] = str(override)
            self.assertEqual(cli.blood(), str(override))

    def test_linked_ancestors_and_output_are_rejected(self):
        link_directory(self.root / "alias", self.web)
        with self.assertRaises(cli.Problem):
            cli.local(self.root, "alias/subdir/file.png")
        link_directory(self.root / ".capillary", self.web)
        with self.assertRaises(cli.Problem):
            with cli.locked(self.root):
                self.fail("acquired a lock through a linked output directory")
        self.assertFalse((self.web / "lock").exists())

    @patch.object(cli, "SYSTEM", "windows")
    @patch.object(cli.platform, "machine", return_value="AMD64")
    @patch.object(shutil, "which", return_value="found")
    def test_windows_doctor(self, which, machine):
        with patch.dict(os.environ, VSCMD_ARG_TGT_ARCH="x86"), self.assertRaisesRegex(cli.Problem, "x64"):
            cli.verify_platform()
        with patch.dict(os.environ, VSCMD_ARG_TGT_ARCH="x64"), patch.object(cli, "blood", return_value="blood"), \
             patch.object(cli, "run", side_effect=["blood " + cli.BLOOD_VERSION, "clang version 18"]), \
             patch("windows_deps.dependencies", return_value=(self.root, self.root)), \
             patch.object(cli.windows, "runtime_version", return_value="140.0.0.1"), \
             contextlib.redirect_stdout(io.StringIO()) as output:
            cli.doctor()
        self.assertIn("WebView2 Runtime 140.0.0.1", output.getvalue())

    def test_doctor_rejects_wrong_compiler_versions(self):
        with contextlib.redirect_stdout(io.StringIO()), patch.object(cli, "blood", return_value="blood"), \
             patch.object(cli, "verify_platform"), patch.object(cli, "SYSTEM", "linux"):
            with patch.object(cli, "run", return_value="blood 0.0.260 (preview)"):
                with self.assertRaisesRegex(cli.Problem, "Expected Blood"):
                    cli.doctor()
            with patch.object(cli, "run", side_effect=["blood " + cli.BLOOD_VERSION, "Ubuntu clang version 14"]):
                with self.assertRaisesRegex(cli.Problem, "Clang 16"):
                    cli.doctor()

    def test_local_packages_use_distinct_contained_paths(self):
        for paths in ["lib", ["lib", "lib"], [None], [123], ["/tmp"], ["../shared"], ["a//b"],
                      ["lib/.hidden"], ["lib\\domain"], ["foo\0bar"]]:
            with self.subTest(paths=paths), self.assertRaises(cli.Problem):
                cli.validate({**self.config, "packages": paths})
        config = cli.validate({**self.config, "packages": ["lib/domain"]})
        (self.root / "src").mkdir()
        (self.root / "src/package.blood").write_text('Package { name: "app" }')
        lib = self.root / "lib/domain"
        lib.parent.mkdir()
        link_directory(lib, self.web)
        with cli.locked(self.root) as output:
            with self.assertRaises(cli.Problem):
                cli.stage_sources(self.root, output, config)
            unlink_directory(lib)
            lib.mkdir()
            with self.assertRaisesRegex(cli.Problem, "package.blood"):
                cli.stage_sources(self.root, output, config)
            (lib / "package.blood").write_text('Package { name: "domain" }')
            staged = cli.stage_sources(self.root, output, config)
            self.assertEqual((lib / "package.blood").read_bytes(), (staged / "lib0/package.blood").read_bytes())
            self.assertIn('"lib0"', (staged / "workspace.blood").read_text())

    def test_new_project_is_self_contained_and_never_overwrites(self):
        project = self.root / "New App"
        args = argparse.Namespace(project=project, name=None, id=None, template="counter")
        cli.scaffold(args)
        self.assertEqual(cli.config_for(project)["name"], "New App")
        self.assertEqual(cli.config_for(project)["profile"], "compact")
        self.assertTrue((project / "capillary.d.ts").is_file())
        self.assertFalse((project / ".capillary").exists())
        with self.assertRaises(cli.Problem):
            cli.scaffold(args)

    def test_ink_template_keeps_its_icon_and_window_ids(self):
        project = self.root / "Coloured Paper"
        args = argparse.Namespace(project=project, name=None, id="dev.test.example", template="ink")
        cli.scaffold(args)
        config = cli.config_for(project)
        self.assertTrue((project / config["icon"]).is_file())
        self.assertTrue((project / "tests/contrast.js").is_file())
        code = (project / "src/main.blood").read_text(encoding="utf-8")
        self.assertIn('title: "Coloured Paper"', code)
        self.assertIn('id: "contrast"', code)
        self.assertIn('Coloured Paper — ', code)

    def test_assets_match_runtime_limits(self):
        folders = ["images#old", "bad\x7f", "url%2f"]
        if os.name != "nt":
            folders.extend(["bad:", "a\\b"])
        for folder in folders:
            with self.subTest(folder=folder):
                source = self.web / folder
                source.mkdir()
                with tempfile.TemporaryDirectory() as temp, self.assertRaises(cli.Problem):
                    cli.copy_tree(self.web, Path(temp) / "dest", web=True)
                source.rmdir()
        # Simulate the earlier path segments without exceeding macOS PATH_MAX.
        (self.web / "é.png").touch()
        prefix = ("a" * 169 + "/") * 6
        with self.assertRaises(cli.Problem):
            cli.copy_tree(self.web, self.root / "out", web=True, prefix=prefix)

    def test_bad_link_changes_the_watch_stamp(self):
        initial = cli.stamp(self.web)
        link = self.web / "broken"
        link_directory(link, self.root / "missing")
        with self.assertRaises(cli.Problem):
            cli.copy_tree(self.web, self.root / "out", web=True)
        broken = cli.stamp(self.web)
        unlink_directory(link)
        self.assertNotEqual(initial, broken)
        self.assertEqual(cli.stamp(self.web), initial)

    def test_hidden_subtrees_and_link_targets_do_not_trigger_rebuilds(self):
        sub = self.web / "assets"
        sub.mkdir()
        initial = cli.stamp(self.web)
        (sub / ".cache").mkdir()
        (sub / ".cache/changes").write_text("hidden")
        self.assertEqual(cli.stamp(self.web), initial)
        external = self.root / "target"
        external.mkdir()
        link_directory(sub / "link", external)
        linked = cli.stamp(self.web)
        self.assertNotEqual(initial, linked)
        (external / "test.txt").touch()
        self.assertEqual(linked, cli.stamp(self.web))

    def test_staging_skips_hidden_files(self):
        (self.web / ".env").write_text("private")
        (self.web / "site.css").write_text("html {}")
        out = self.root / "out"
        cli.copy_tree(self.web, out, web=True)
        self.assertEqual([p.name for p in out.iterdir()], ["site.css"])

    def test_archive_cannot_follow_a_symlink(self):
        target = self.root / "release"
        target.mkdir()
        bundle = self.root / "staging/Probe"
        bundle.mkdir(parents=True)
        sentinel = self.root / "sentinel"
        sentinel.write_text("leave intact")
        for system, suffix in [("linux", "tar.gz"), ("macos", "zip"), ("windows", "zip")]:
            with patch.object(cli, "SYSTEM", system), patch.object(cli.platform, "machine", return_value="arm64"):
                arch = "x64" if system == "windows" else "arm64"
                link = target / f"Probe-1.0.0-{system}-{arch}.{suffix}"
                if os.name == "nt":
                    link_directory(link, self.web)
                else:
                    link.symlink_to(sentinel)
                with self.assertRaises(cli.Problem):
                    cli.make_archive(bundle, target, self.config)
                self.assertEqual(sentinel.read_text(), "leave intact")

    def test_assembly_keeps_last_good_release(self):
        project = self.root
        (project / "capillary.json").write_text(json.dumps(self.config))
        release = project / ".capillary/release/Probe"
        release.mkdir(parents=True)
        (release / "prior").write_text("keep")
        work = project / "work"
        work.mkdir()
        (self.web / "index.html").write_text("ready")

        def fake_compile(work, exe, mode, *, host_opt):
            self.assertEqual(host_opt, "-Os")
            exe.write_text("placeholder")

        with patch.object(cli, "SYSTEM", "linux"), patch.object(cli, "stage_sources", return_value=work), \
             patch.object(cli, "verify_platform"), patch.object(cli, "blood", return_value="blood"), \
             patch.object(cli, "run", return_value='{"windows":[{"id":"main","page":"index.html"}]}'), \
             patch.object(cli, "compile_native", fake_compile), \
             patch.object(shutil, "make_archive", side_effect=OSError("no space")):
            with self.assertRaises(OSError):
                cli.build(project, archive=True)
        self.assertEqual((release / "prior").read_text(), "keep")

    @patch.object(cli, "SYSTEM", "windows")
    def test_windows_bridge_wraps_the_complete_installer_in_every_mode(self):
        transport = (cli.NATIVE / "windows/transport.js").read_text(encoding="utf-8")
        for mode in ("release", "dev", "smoke"):
            with self.subTest(mode=mode):
                with patch.object(cli, "SYSTEM", "linux"):
                    cli.install_bridge(self.web, mode)
                original = (self.web / "bridge.js").read_text(encoding="utf-8")
                cli.install_bridge(self.web, mode)
                self.assertEqual((self.web / "bridge.js").read_text(encoding="utf-8"),
                                 "((metadata) => {\n" + transport + "\n" + original + "\n(metadata);\n})")

    @patch.object(cli, "SYSTEM", "windows")
    def test_windows_package_links_the_dll_and_static_loader(self):
        project = self.root / "Example project"
        cli.scaffold(argparse.Namespace(project=project, name="Test App", id=None, template="counter"))
        sdk, headers = self.root / "WebView2 SDK", self.root / "headers"
        compiled, blood_opts = [], []

        def run(*args, cwd=None, capture=False, env=None):
            self.assertIsNone(env)
            if args[:2] == ("blood", "run"):
                return '{"windows":[{"id":"main","page":"index.html"}]}'
            if args[0] == "blood":
                blood_opts.append(args[args.index("--opt") + 1])
                self.assertIn("cdylib", args)
                self.assertIn("Capillary.h", args)
                (cwd / "Capillary.h").write_text("test header")
                (cwd / args[args.index("-o") + 1]).write_bytes(b"dll")
            elif args[0] == "cl.exe":
                self.assertIn("/DCAP_DEV=0", args)
                self.assertIn("/DCAP_TEST=0", args)
                if "/std:c17" in args:
                    self.assertIn(cli.NATIVE / "runtime.c", args)
                else:
                    self.assertIn("/std:c++17", args)
                    self.assertIn(sdk / "build/native/include", args)
                    self.assertIn(headers, args)
                    for source in (cli.NATIVE / "windows").glob("*.cpp"):
                        self.assertIn(source, args)
                        (cwd / source.with_suffix(".obj").name).write_bytes(b"obj")
                    compiled.append(next(arg for arg in args if arg in ("/O1", "/O2")))
            elif args[0] == "lld-link.exe":
                self.assertIn("Capillary.lib", args)
                self.assertIn(sdk / "build/native/x64/WebView2LoaderStatic.lib", args)
                self.assertIn("/SUBSYSTEM:WINDOWS", args)
                self.assertIn("/ENTRY:mainCRTStartup", args)
                self.assertIn("/MANIFEST:EMBED", args)
                self.assertIn(f"/MANIFESTINPUT:{cli.NATIVE / 'windows/app.manifest'}", args)
                out, = [a[5:] for a in args if str(a).startswith("/OUT:")]
                Path(out).write_bytes(b"exe")
            else:
                self.assertEqual(args[0].name, "Test App.exe")
                self.assertEqual(args[1], "--capillary-describe")
                self.assertTrue(capture)
                return '{"windows":[{"id":"main","page":"index.html"}]}'

        with patch.object(cli, "verify_platform"), patch.object(cli, "blood", return_value="blood"), \
             patch.object(cli, "run", side_effect=run), patch("windows_deps.dependencies", return_value=(sdk, headers)):
            bundle, exe = cli.build(project, archive=True)
            cli.build(project)
            cli.build(project, profile="performance")
            cli.build(project, profile="balanced")
            self.assertEqual(blood_opts, ["z", "z", "3", "s"])
            self.assertEqual(compiled, ["/O1", "/O2"])
        self.assertEqual(exe, bundle / "Test App.exe")
        self.assertEqual(exe.read_bytes(), b"exe")
        with zipfile.ZipFile(bundle.parent / "Test App-0.1.0-windows-x64.zip") as archive:
            self.assertEqual(archive.read("Test App/Capillary.dll"), b"dll")
            self.assertEqual(archive.read("Test App/Test App.exe"), b"exe")
            self.assertIn("Test App/resources/web/index.html", archive.namelist())
            self.assertIn("Test App/resources/NOTICES.txt", archive.namelist())
            self.assertEqual(json.loads(archive.read("Test App/resources/app.json"))["platform"], "windows")
            self.assertFalse(any(name.endswith((".lib", ".obj", ".res", "Loader.dll")) for name in archive.namelist()))

    @patch.object(cli, "SYSTEM", "windows")
    def test_windows_dev_rebuild_avoids_the_running_executable(self):
        (self.root / "capillary.json").write_text(json.dumps(self.config))
        children = [Mock(returncode=0) for _ in range(3)]
        for child in children:
            child.poll.return_value = None
        children[-1].poll.return_value = 0
        targets = []

        def build(project, mode, *, dev_output, live_dir=None):
            self.assertIsNone(live_dir)
            targets.append(dev_output)
            if len(targets) == 2:
                raise cli.Problem("invalid edit")
            if len(targets) == 3:
                children[0].stdin.close.assert_not_called()
            return dev_output, dev_output / "Probe.exe"

        with patch.object(cli.time, "sleep"), patch.object(cli, "stamp", side_effect=range(12)), \
             patch.object(cli, "build", side_effect=build), patch.object(cli, "run", return_value='{"windows":[]}'), \
             patch.object(subprocess, "Popen", side_effect=children), \
             contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()) as err:
            self.assertEqual(cli.develop(self.root), 0)
        self.assertIn("invalid edit", err.getvalue())
        self.assertNotEqual(targets[0], targets[1])
        self.assertEqual(targets[1], targets[2])
        self.assertEqual(targets[0], targets[3])
        children[0].stdin.close.assert_called_once()

    @patch.object(cli, "SYSTEM", "windows")
    def test_windows_icon_resource(self):
        icon = cli.ROOT / "examples/ink/artifacts/app-icon/v1/Ink.png"

        def resize(*args, cwd, env=None):
            if args[0] == "powershell.exe":
                self.assertEqual(env["CAP_ICON"], str(icon))
                for size in env["CAP_SIZES"].split(","):
                    (cwd / f"{size}.png").write_bytes(size.encode("ascii"))
            else:
                self.assertEqual(args[0], "rc.exe")
                self.assertIn('101 ICON "App.ico"', (cwd / "App.rc").read_text())

        with patch.object(cli, "run", side_effect=resize):
            cli.install_icon(icon, self.web, self.root)
        data = (self.root / "App.ico").read_bytes()
        self.assertEqual(struct.unpack_from("<HHH", data), (0, 1, 7))
        for i, size in enumerate((16, 24, 32, 48, 64, 128, 256)):
            width, height, length, offset = struct.unpack_from("<BB6xII", data, 6 + i * 16)
            self.assertEqual((width or 256, height or 256), (size, size))
            self.assertEqual(data[offset:offset + length], str(size).encode("ascii"))

    def test_icon_requires_a_full_size_png(self):
        broken = self.root / "Icon.png"
        broken.write_bytes(b"not an icon")
        with self.assertRaises(cli.Problem):
            cli.install_icon(broken, self.web, self.root)
        icon = cli.ROOT / "examples/ink/artifacts/app-icon/v1/Ink.png"
        with patch.object(cli, "SYSTEM", "linux"):
            cli.install_icon(icon, self.web, self.root)
        self.assertEqual((self.web / "App.png").read_bytes(), icon.read_bytes())

    def test_exclusive_lock(self):
        with cli.locked(self.root):
            with self.assertRaises(cli.Problem):
                with cli.locked(self.root):
                    self.fail("acquired a second lock")


if __name__ == "__main__":
    unittest.main()
