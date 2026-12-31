"""Check the comparison's sample validation without launching apps."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

import compare


class ComparisonTests(unittest.TestCase):
    @patch.object(compare.time, "sleep")
    def test_only_retry_ambiguous_memory(self, sleep):
        args = ("tauri", None, None, None)
        responses = [compare.AmbiguousHelpers(), {"readyMs": 5000}]
        with patch.object(compare, "sample", side_effect=responses), patch("builtins.print"):
            self.assertEqual(compare.verified_sample(*args), {"readyMs": 5000, "discardedLaunches": 1})
        sleep.assert_called_once_with(1)
        with patch.object(compare, "sample", side_effect=RuntimeError("Renderer failed")) as sample:
            with self.assertRaisesRegex(RuntimeError, "Renderer failed"):
                compare.verified_sample(*args)
            sample.assert_called_once()

    def test_process_snapshot_reads_long_executable_paths(self):
        path = "/System/Library/" + "Frameworks/" * 12 + "com.apple.WebKit.WebContent"
        with patch.object(compare, "output", return_value=f"345 1 {path}") as read:
            self.assertEqual(compare.processes(), {345: (1, "com.apple.WebKit.WebContent")})
            read.assert_called_once_with("ps", "-axww", "-o", "pid=,ppid=,comm=")

    def test_webkit_requires_one_new_set_of_services(self):
        before = {1: (0, "launchd"), 2: (1, "com.apple.WebKit.WebContent")}
        services = {3: "com.apple.WebKit.WebContent", 4: "com.apple.WebKit.GPU",
                    5: "com.apple.WebKit.Networking"}
        current = {**before, **{pid: (1, name) for pid, name in services.items()}}
        with patch.object(compare, "processes", return_value=current):
            self.assertEqual(compare.helpers("capillary", 10, before), services)
            current[6] = (1, "com.apple.WebKit.GPU")
            with self.assertRaisesRegex(RuntimeError, "Ambiguous"):
                compare.helpers("tauri", 10, before)
            del current[3]
            with self.assertRaisesRegex(RuntimeError, "Ambiguous"):
                compare.helpers("tauri", 10, before)

    def test_software_rendering_requires_a_virtual_mac_and_no_gpu_service(self):
        current = {3: (1, "com.apple.WebKit.WebContent"), 4: (1, "com.apple.WebKit.Networking")}
        with patch.object(compare, "processes", return_value=current), patch.object(compare, "virtual_mac") as vm:
            vm.return_value = False
            with self.assertRaises(compare.AmbiguousHelpers):
                compare.helpers("capillary", 9, {})
            vm.return_value = True
            self.assertEqual(set(compare.helpers("capillary", 9, {})), {3, 4})
            current[5] = (1, "com.apple.WebKit.GPU")
            self.assertEqual(set(compare.helpers("tauri", 9, {})), {3, 4, 5})
            with self.assertRaises(compare.AmbiguousHelpers):
                compare.helpers("tauri", 9, {5: current[5]})
            del current[5]
            current[4] = current[3]
            with self.assertRaises(compare.AmbiguousHelpers):
                compare.helpers("capillary", 9, {})

    def test_electron_includes_descendants_and_requires_renderer(self):
        current = {1: (0, "launchd"), 2: (1, "Counter"), 3: (2, "Helper"),
                   4: (3, "Helper (Renderer)"), 5: (1, "Unrelated (Renderer)")}
        with patch.object(compare, "processes", return_value=current):
            self.assertEqual(compare.helpers("electron", 2, {}), {3: "Helper", 4: "Helper (Renderer)"})
            del current[4]
            with self.assertRaisesRegex(RuntimeError, "Missing"):
                compare.helpers("electron", 2, {})

    def test_report_requires_full_batch(self):
        for report in ({"error": "Wrong count"}, {"calls": 50, "elapsedMs": 1},
                       {"calls": 1000, "elapsedMs": 0}, {"calls": 1000, "elapsedMs": 91, "sustainedCalls": 3000, "sustainedMs": 200}):
            read, write = os.pipe()
            with os.fdopen(read, "rb", buffering=0) as stream:
                with os.fdopen(write, "w") as writer:
                    print("Application log", file=writer)
                    print("BENCH", json.dumps(report), file=writer)
                proc = SimpleNamespace(stdout=stream)
                if report.get("elapsedMs") == 91:
                    self.assertEqual(compare.read_report(proc), report)
                else:
                    with self.assertRaisesRegex(RuntimeError, "verification failed"):
                        compare.read_report(proc)

    def test_ledger_rejects_counter_or_partial_query_batch(self):
        def read_record(row):
            read, write = os.pipe()
            with os.fdopen(read, "rb", buffering=0) as stream:
                with os.fdopen(write, "w") as writer:
                    print("BENCH", json.dumps(row), file=writer)
                return compare.read_report(SimpleNamespace(stdout=stream), "ledger")

        counter = {"calls": 1000, "elapsedMs": 50, "sustainedCalls": 3000, "sustainedMs": 200}
        full = dict(counter, rows=1_000_000, queryCalls=96, queryElapsedMs=84.5, maskedElapsedMs=23)
        self.assertEqual(read_record(full), full)
        for bad in (counter, dict(full, maskedElapsedMs=0), dict(full, sustainedCalls=2999), dict(full, rows=999_999), dict(full, queryCalls=95),
                    dict(full, queryElapsedMs=0), dict(full, queryElapsedMs=float("nan")),
                    dict(full, elapsedMs=float("inf")), dict(full, error="wrong total")):
            with self.assertRaisesRegex(RuntimeError, "verification failed"):
                read_record(bad)

    def test_background_launch_matches_only_the_private_executable(self):
        path = Path("/tmp/app fixture/Counter.app/Contents/MacOS/Counter")
        rows = f"12 /Applications/Counter.app/Contents/MacOS/Counter\n31 {path}\n33 {path} Helper"
        with patch.object(compare, "output", return_value=rows):
            self.assertEqual(compare.bundle_pids(path), [31])

    def test_background_counter_keeps_counter_workload(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            compare.fixtures(root, compare.APPS, "counter-background")
            settings = json.loads((root / "tauri/src-tauri/tauri.conf.json").read_text())
            self.assertFalse(settings["app"]["windows"][0]["focus"])
            for app in compare.APPS:
                web = root / app / "web"
                self.assertFalse((web / "queries.js").exists())
                self.assertEqual((web / "main.js").read_bytes(), (compare.HERE / "web/main.js").read_bytes())

    def test_query_summary_excludes_warmups_and_balances_launch_order(self):
        order = []

        def build(app, *args):
            return app, {"warmBuildMs": [4, 1, 2], "installedBytes": 123}

        def sample(app, *args):
            order.append(app)
            return dict(readyMs=5, cpuMs=1, energyJ=2, roundTripUs=1, sustainedUs=1, maskedUs=9, hostBytes=1, totalBytes=2,
                        queryUs=[999, 40, 10, 30][order.count(app) - 1])

        with patch.object(compare, "build", build), patch.object(compare, "verified_sample", sample), \
                patch.object(compare, "output", return_value="1"), patch("builtins.print"):
            report = compare.compare(None, compare.APPS, 3, 3, {}, {}, "ledger")
        a, b, c = compare.APPS
        self.assertEqual(order, [a, b, c, a, b, c, b, c, a, c, a, b])
        for result in report["results"].values():
            self.assertEqual(result["summary"]["queryUs"], {"min": 10, "median": 30, "max": 40})
            self.assertEqual(result["summary"]["warmBuildMs"]["median"], 2)

    def test_ledger_fixtures_share_oracle_and_renderer(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            compare.fixtures(root, compare.APPS, "ledger")
            for filename in ("index.html", "main.js", "queries.js", "style.css"):
                copies = {(root / app / "web" / filename).read_bytes() for app in compare.APPS}
                self.assertEqual(len(copies), 1)
            cases = (root / "capillary/web/queries.js").read_text()
            self.assertIn("[0, 0, 365, 30923872492]", cases)
            self.assertIn("[5, 20, 20, 0]", cases)
            self.assertIn("[7, 45, 120, 6428849394]", cases)
            compare.fixtures(root / "old", ["capillary"], "counter")
            self.assertFalse((root / "old/capillary/web/queries.js").exists())
            self.assertIn("increment", (root / "old/capillary/src/main.blood").read_text())

    @unittest.skipUnless(shutil.which("node"), "requires Node")
    def test_renderer_checks_each_last_timed_reply(self):
        # Both sum passes use four boundaries, 24 warmups and 96 timed requests.
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            compare.fixtures(root, ["electron"], "ledger")
            web = root / "electron/web"
            program = (web / "queries.js").read_text() + """
                let reads = 0, sums = 0, masks = 0;
                const fail = process.argv[1];
                const answer = ({category, first, end}) => [...boundaries, ...queries].find(
                    ([c, f, e]) => c === category && f === first && e === end)[3];
                global.document = {querySelector: () => ({})};
                global.window = {ledger: {
                    read() { return ++reads === 4051 && fail === "reads" ? 0 : 1000000; },
                    sum(query) { return answer(query) + (++sums === 124 && fail === "sum" ? 1 : 0); },
                    masked(query) { return answer(query) + (++masks === 124 && fail === "masked" ? 1 : 0); },
                    report(result) { console.log(JSON.stringify({reads, sums, masks, ...JSON.parse(result)})); }
                }};
            """ + (web / "main.js").read_text()
            for stage, expected in [("sum", (1051, 124, 0)), ("masked", (1051, 124, 124)),
                                    ("reads", (4051, 124, 124)), ("ok", (4051, 124, 124))]:
                with self.subTest(stage=stage):
                    result = json.loads(subprocess.check_output(["node", "-e", program, stage], text=True))
                    self.assertEqual((result["reads"], result["sums"], result["masks"]), expected)
                    self.assertEqual("error" in result, stage != "ok")


if __name__ == "__main__":
    unittest.main()
