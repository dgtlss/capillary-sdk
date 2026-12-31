import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
import cli
import compute
import tasks


class Tasks(unittest.TestCase):
    def test_limits_and_grants(self):
        self.assertEqual(tasks.engines({}), [])
        self.assertEqual(tasks.engines({"tasks": {}, "engines": ["search"]}), ["search"])
        self.assertEqual(tasks.engines({"tasks": {}}), ["search"])
        for invalid in [None, True, [], {"maxThreads": False}, {"workers": 17}, {"bad": 1},
                        {"cpuMs": 0}, {"cpuMs": 3600001}, {"maxMemoryBytes": -1}]:
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                tasks.validate({"tasks": invalid})
        with self.assertRaises(ValueError):
            compute.flags({"compute": {"workers": 4}, "tasks": {"workers": 8}})
        flags = compute.flags({"compute": {"workers": 2}, "tasks": {"cpuMs": 200}})
        self.assertIn("-DCAP_CUSTOM_COMPUTE=1", flags)
        self.assertIn("-DCAP_COMPUTE_WORKERS=2", flags)
        self.assertIn("-DCAP_TASK_CPU_MS=200", flags)
        spec = {"windows": [{"id": "main", "compute": ["indexFiles", "search"]}]}
        tasks.check_declarations({"tasks": {}}, spec)
        spec["windows"][0]["compute"] = ["sumBytes"]
        with self.assertRaises(ValueError):
            tasks.check_declarations({"tasks": {}, "buffers": {"b": {"windows": ["other"]}}}, spec)
        spec["windows"][0]["compute"] = ["other"]
        with self.assertRaises(ValueError):
            tasks.check_declarations({"tasks": {}}, spec)

    def test_staging(self):
        for custom in (True, False):
            config = {"tasks": {}}
            if custom:
                config["compute"] = {}
            with tempfile.TemporaryDirectory() as folder:
                work = Path(folder)
                shutil.copytree(ROOT / "bridge", work / "bridge")
                compute.stage(work, config)
                source = (work / "bridge/abi.blood").read_text()
                self.assertIn('export("cap_task_index")', source)
                self.assertEqual("app.compute(job)" in source, custom)
                self.assertIn('Dep { name: "search" }', (work / "bridge/package.blood").read_text())
                for mode in ("release", "dev", "smoke"):
                    cli.install_bridge(work, mode, config=config)
                    js = (work / "bridge.js").read_text()
                    self.assertIn("function indexFiles", js)
                    self.assertNotIn("/* TASK_LIMITS */", js)
                cli.write_types(work)
                self.assertIn("interface CapillaryTasks", (work / "capillary.d.ts").read_text())

    @unittest.skipUnless(sys.platform != "win32" and shutil.which("clang"), "POSIX scheduler test")
    def test_document_ownership_and_budgets(self):
        with tempfile.TemporaryDirectory() as folder:
            work = Path(folder)
            (work / "Capillary.h").write_text("""
#include <stdbool.h>
#include <stdint.h>
#include <stddef.h>
int32_t blood_last_trap_code(void);
uint64_t cap_task_index(const uint8_t *, size_t, uint64_t);
bool cap_task_search(uint64_t, const uint8_t *, size_t, uint64_t);
bool cap_task_drop(uint64_t);
""")
            flags = compute.flags({"tasks": {"workers": 2, "cpuMs": 10, "maxMemoryBytes": 8192, "maxWork": 64}})
            subprocess.run(["clang", "-Wall", "-Wextra", "-Werror", "-pthread", "-O2", "-DCAP_LIVE=1",
                            *flags, "-I", work, "-I", ROOT / "native", ROOT / "native/compute.c",
                            ROOT / "native/runtime.c", ROOT / "tests/tasks.c", "-o", work / "test"], check=True)
            subprocess.run([work / "test"], check=True, timeout=15)


if __name__ == "__main__":
    unittest.main()
