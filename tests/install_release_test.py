"""Offline SDK installation tests. Set MAKENSIS to exercise a specific compiler."""
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
import zipfile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
import install_release
import sdk

VERSION = (ROOT / "VERSION").read_text().strip()


def sources(root):
    names = sdk.REQUIRED | {str(path.relative_to(root).as_posix()) for folder in ("tools", "templates/basic", "renderer")
                            for path in (root / folder).rglob("*")
                            if path.is_file() and sdk.source_path(path.relative_to(root).as_posix())}
    for name in sorted(names):
        yield name, 0o100755 if name == "capillary" else 0o100644, (root / name).read_bytes()


class InstallationTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(prefix="capillary install ")
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        with patch.object(sdk, "indexed_sources", sources):
            self.archive = sdk.package(ROOT, self.root, VERSION)
        self.script = self.root / "install.sh"
        install_release.render(install_release.TEMPLATES / "install.sh", self.script, VERSION, self.archive)

    def run_installer(self, *args, success=True):
        cmd = ["sh", "-s", "--", *args]
        result = subprocess.run(cmd, input=self.script.read_text(), cwd=self.root, text=True,
                                capture_output=True, env={**os.environ, "HOME": str(self.root)})
        self.assertEqual(result.returncode == 0, success, result.stdout + result.stderr)
        return result

    @unittest.skipIf(os.name == "nt", "POSIX installer")
    def test_real_install_upgrade_corruption_and_uninstall(self):
        launcher = self.root / ".local/bin/capillary"
        for _ in range(2):
            self.run_installer("--archive", self.archive)
            self.assertTrue(launcher.is_symlink())
            self.assertEqual(subprocess.check_output([launcher, "--version"], cwd=self.root,
                                                      text=True).strip(), "Capillary " + VERSION)
        self.archive.write_bytes(b"another release")
        failure = self.run_installer("--archive", self.archive, success=False)
        self.assertIn("SHA-256 mismatch", failure.stderr)
        subprocess.run([launcher, "new", "Demo", "--id", "dev.example.demo"], cwd=self.root, check=True)
        self.run_installer("--uninstall")
        self.assertFalse(launcher.is_symlink())
        self.assertFalse((self.root / ".local/lib/capillary-sdk").exists())
        self.assertTrue((self.root / "Demo/capillary.json").is_file())

    @unittest.skipIf(os.name == "nt", "POSIX installer")
    def test_refuses_unowned_paths(self):
        launcher = self.root / "bin/capillary"
        launcher.parent.mkdir()
        launcher.symlink_to(self.archive)
        for option in (["--archive", self.archive], ["--uninstall"]):
            self.run_installer("--prefix", self.root, *option, success=False)
            self.assertEqual(launcher.resolve(), self.archive)
        launcher.unlink()
        previous = self.root / "lib/capillary-sdk"
        previous.mkdir(parents=True)
        self.run_installer("--prefix", self.root, "--uninstall", success=False)
        self.assertTrue(previous.is_dir())

    def test_rejects_changed_zip_before_compiling(self):
        self.archive.write_bytes(b"changed")
        with self.assertRaisesRegex(ValueError, "SHA-256 mismatch"):
            install_release.generate(self.archive, VERSION, "unused")

    def test_release_metadata_matches_artifacts(self):
        compiler = os.environ.get("MAKENSIS") or shutil.which("makensis")
        if compiler:
            output = install_release.generate(self.archive, VERSION, Path(compiler).resolve())
        else:
            def compile_fixture(cmd, cwd, check):
                self.assertTrue((cwd / "payload/capillary.cmd").is_file())
                self.assertIn('Delete "$INSTDIR\\sdk\\tools\\cli.py"', (cwd / "remove.nsh").read_text())
                (cwd / "capillary-sdk.exe").write_bytes(b"MZfixture")

            with patch.object(subprocess, "run", compile_fixture):
                output = install_release.generate(self.archive, VERSION, "makensis")
        assets = output / "assets"
        installer = assets / f"capillary-sdk-{VERSION}-windows-x64.exe"
        self.assertEqual(installer.read_bytes()[:2], b"MZ")
        base = f"https://github.com/dgtlss/capillary-sdk/releases/download/v{VERSION}/"
        for script in (output / "Formula/capillary.rb", assets / "install.sh"):
            self.assertIn(base + self.archive.name, script.read_text())
            self.assertIn(sdk.digest(self.archive), script.read_text())
        with zipfile.ZipFile(assets / f"capillary-winget-{VERSION}.zip") as bundle:
            self.assertEqual(len(bundle.namelist()), 3)
            directory = f"manifests/d/Dgtlss/Capillary/{VERSION}/"
            manifest = bundle.read(directory + "Dgtlss.Capillary.installer.yaml").decode()
        for text in (manifest, (assets / "install.ps1").read_text()):
            self.assertIn(base + installer.name, text)
            self.assertIn(sdk.digest(installer), text)
        checksums = (assets / "SHA256SUMS").read_text().splitlines()
        self.assertEqual(len(checksums), 6)
        for line in checksums:
            digest, filename = line.split()
            path = self.root / filename if filename.startswith(self.archive.name) else assets / filename
            self.assertEqual(sdk.digest(path), digest)


if __name__ == "__main__":
    unittest.main()
