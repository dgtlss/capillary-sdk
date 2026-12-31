import os
from pathlib import Path
import shutil
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import cli
import native_cache


class IncrementalBuild(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(prefix="Capillary's test ")
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()

    def test_bridge_cache_checks_toolchain_inputs_and_both_outputs(self):
        work = self.root / "work"
        work.mkdir()
        compiler = self.root / "blood"
        compiler.touch()
        (self.root / ".archive-sha256").write_bytes(b"toolchain")
        source = work / "main.blood"
        source.write_text("first")
        calls = []
        def compile(*args, cwd):
            calls.append(args)
            (cwd / "Capillary.h").write_text("header")
            (cwd / "libCapillary.a").write_text(source.read_text())
        def build(opt="z"):
            declared = native_cache.build_bridge(compile, work, compiler, [opt], lambda cwd: {"text":source.read_text()})
            self.assertEqual(declared["text"], source.read_text())
            self.assertEqual((work / "Capillary.h").read_text(), "header")
            self.assertEqual((work / "libCapillary.a").read_text(), source.read_text())
            for name in ("libCapillary.a", "Capillary.h"):
                (work / name).unlink()
        with patch.object(native_cache, "directory", return_value=self.root), patch.dict(os.environ, CAPILLARY_NO_CACHE=""):
            build()
            build()
            self.assertEqual(len(calls), 1)
            next(self.root.glob("bridge-*")).write_bytes(b"corrupt")
            build()
            source.write_text("second")
            build()
            compiler.write_text("new version")
            build()
            build("s")
            source.write_text("Ffi {}")
            build()
            build()
            self.assertEqual(len(calls), 7)

    def test_sources_reuse_clean_files_only(self):
        src = self.root / "src"
        src.mkdir()
        manifest = src / "package.blood"
        manifest.write_text("first")
        script = src / "main.blood"
        script.write_text("start")
        with cli.locked(self.root) as out:
            work = cli.stage_sources(self.root, out, {})
            original = work / "app/main.blood"
            os.utime(original, (12345678, 12345678))
            (work / "libCapillary.a").touch()
            (work / "app/unwanted.blood").touch()
            manifest.write_text("other")
            cli.stage_sources(self.root, out, {})
            self.assertEqual(original.stat().st_mtime, 12345678)
            self.assertEqual((work / "app/package.blood").read_text(), "other")
            self.assertFalse((work / "app/unwanted.blood").exists())
            self.assertFalse((work / "libCapillary.a").exists())
            script.unlink()
            cli.stage_sources(self.root, out, {})
            self.assertFalse(original.exists())

    @unittest.skipUnless(os.name == "posix" and shutil.which("clang"), "uses Clang on Unix")
    def test_object_reuse_and_invalidation(self):
        header = self.root / "Capillary.h"
        header.write_text("#define ABI 1\n")
        dep = self.root / "local header.h"
        dep.write_text("#define VALUE 4\n")
        src = self.root / "main.c"
        src.write_text('#include "local header.h"\n#include "Capillary.h"\nint read_value(void){return VALUE+ABI;}')
        with patch.object(native_cache, "directory", return_value=self.root), patch.object(cli, "run", wraps=cli.run) as run:
            def build(*flags):
                return native_cache.objects(run, self.root, [src], flags)[0]
            obj = build()
            expected = obj.read_bytes()
            self.assertEqual(build(), obj)
            self.assertEqual(sum("-c" in args.args for args in run.call_args_list), 1)
            obj.write_bytes(b"corrupt")
            self.assertEqual(build().read_bytes(), expected)
            dep.write_text("#define VALUE 5\n")
            self.assertNotEqual(build().read_bytes(), expected)
            self.assertNotEqual(build("-DCAP_TEST=1"), obj)
            self.assertNotEqual(build("-Oz"), build("-Os"))
            header.write_text("#define ABI 2\n")
            self.assertNotEqual(build(), obj)
            self.assertEqual(sum("-c" in args.args for args in run.call_args_list), 7)


if __name__ == "__main__":
    unittest.main()
