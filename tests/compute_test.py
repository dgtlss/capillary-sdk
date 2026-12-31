import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
import compute


class ComputeTests(unittest.TestCase):
    def test_configuration(self):
        self.assertEqual(compute.flags({}), [])
        self.assertIn("-DCAP_COMPUTE_WORKERS=4", compute.flags({"compute": {}}))
        for spec in [None, True, [], {"unexpected": 1}, {"queue": 1.5}, {"workers": True},
                     {"workers": 0}, {"maxInputBytes": 1048577}, {"timeoutMs": -1},
                     {"maxWork": 2**53}, {"queue": 129}, {"maxThreads": 0}, {"maxThreads": 17},
                     {"maxMemoryBytes": False}, {"maxMemoryBytes": 2**53}]:
            with self.subTest(spec=spec), self.assertRaises(ValueError):
                compute.flags({"compute": spec})

    def test_only_enabled_projects_gain_an_export_and_dll_callback(self):
        with tempfile.TemporaryDirectory() as directory:
            work = Path(directory)
            bridge = work / "bridge"
            shutil.copytree(ROOT / "bridge", bridge)
            compute.stage(work, {})
            self.assertNotIn("cap_compute", (bridge / "abi.blood").read_text())
            compute.stage(work, {"compute": {}})
            self.assertIn('@export("cap_compute")', (bridge / "abi.blood").read_text())
            self.assertIn("compute_callback.h", (bridge / "deliver.c").read_text())
            self.assertTrue((bridge / "compute_callback.h").is_file())

    @unittest.skipUnless(sys.platform != "win32" and shutil.which("clang"), "POSIX scheduler test")
    def test_parallel_scheduler(self):
        with tempfile.TemporaryDirectory() as directory:
            work = Path(directory)
            (work / "Capillary.h").write_text("""
#include <stdbool.h>
#include <stdint.h>
#include <stddef.h>
int32_t blood_last_trap_code(void);
bool cap_compute(const uint8_t *, size_t, const uint8_t *, size_t, uint64_t, uint64_t);
""")
            flags = compute.flags({"compute": {"workers": 2, "queue": 3, "maxInputBytes": 40,
                                                "maxWork": 5, "timeoutMs": 1000,
                                                "maxThreads": 3, "maxMemoryBytes": 32}})
            subprocess.run(["clang", "-Wall", "-Wextra", "-Werror", "-O2", "-pthread", "-DCAP_LIVE=1",
                            *flags, "-I", work, "-I", ROOT / "native", ROOT / "native/compute.c",
                            ROOT / "native/runtime.c", ROOT / "tests/compute.c", "-o", work / "test"], check=True)
            subprocess.run([work / "test"], check=True, timeout=10)


if __name__ == "__main__":
    unittest.main()
