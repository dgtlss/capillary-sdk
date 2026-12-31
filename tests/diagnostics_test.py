"""Portable fixture tests for the diagnostics CLI, with no real network traffic."""
import argparse
import contextlib
import io
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import cli
import diagnostics as diag


class DiagnosticsTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.project = Path(temp.name).resolve()
        self.config = {"name": "My App", "id": "org.test.app", "version": "1.0.0"}
        (self.project / "capillary.json").write_text(json.dumps(self.config))
        self.report = self.project / "results/local.json"
        self.parser = argparse.ArgumentParser()
        diag.commands(self.parser.add_subparsers())
        self.console = io.StringIO()
        self.usage = {"peakMemoryBytes": 131, "cpuMs": 14, "elapsedMs": 200}

    def invoke(self, command, *options):
        args = self.parser.parse_args([command, str(self.project), "--json", "--report", str(self.report), *options])
        with contextlib.redirect_stdout(self.console), contextlib.redirect_stderr(io.StringIO()):
            args.diagnostics_action(args)

    @patch.object(diag, "measure")
    def test_budgets_include_equality_and_aggregate_correctly(self, measure):
        measure.return_value = 125000, [{"startupMs": n, "peakMemoryBytes": mib * diag.MIB,
                                         "cpuMs": mib, "elapsedMs": n + 100}
                                        for n, mib in [(400, 18), (10, 32), (150, 8)]]
        self.invoke("profile", "--max-memory-mib", "32", "--max-startup-ms", "150", "--max-size-bytes", "125000",
                    "--max-cpu-ms", "32", "--max-elapsed-ms", "500")
        measure.assert_called_once_with(self.project, 3, 30, None, 1)
        result = json.loads(self.console.getvalue())
        self.assertEqual(result, json.loads(self.report.read_bytes()))
        self.assertEqual(result["metrics"], {"installedBytes": 125000, "startupMs": 150,
                                            "peakMemoryBytes": 32 * diag.MIB, "cpuMs": 32, "elapsedMs": 500})
        self.assertEqual(result["exceeded"], [])

    @patch.object(diag, "measure", return_value=(2, [{"startupMs": 7, "peakMemoryBytes": 1, "cpuMs": 1, "elapsedMs": 10}]))
    def test_budget_failure_preserves_report(self, measure):
        with self.assertRaisesRegex(ValueError, "budget exceeded"):
            self.invoke("profile", "--repeat", "1", "--max-memory-mib", "0", "--max-startup-ms", "6",
                        "--max-size-bytes", "1")
        result = json.loads(self.report.read_bytes())
        self.assertCountEqual(result["exceeded"], ["installedBytes", "startupMs", "peakMemoryBytes"])
        self.assertEqual(result, json.loads(self.console.getvalue()))

    @patch.object(diag, "measure")
    def test_reject_invalid_limits_before_build(self, measure):
        for key, value in [("--max-size-bytes", "-1"), ("--repeat", "0"), ("--timeout", "0"),
                           ("--timeout", "3601"), ("--repeat", "101"), ("--iterations", "0"),
                           ("--iterations", "2"), ("--max-cpu-ms", "-1"), ("--max-elapsed-ms", "-1")]:
            with self.subTest(key=key), self.assertRaises(ValueError):
                self.invoke("profile", key, value)
        measure.assert_not_called()

    def test_workload_uses_smoke_driver_without_collecting_result(self):
        def launch(exe, env, timeout):
            body = Path(env["CAP_TEST_SCRIPT"]).read_text()
            self.assertIn("const capillaryTest", body)
            self.assertEqual(body.count("return 'private'"), 1)
            self.assertIn("i < 3; i++) await runWorkload()", body)
            self.assertTrue(body.endswith("return null;"))
            (Path(env["CAP_TEST_DIR"]) / "result.json").write_text('{"readyMs":1,"result":"private"}')
            return self.usage
        script = self.project / "custom.js"
        script.write_text("return 'private'")
        with patch.object(diag, "launch_usage", side_effect=launch):
            self.assertEqual(diag.sample("app", "target", 10, script, iterations=3), {"startupMs": 1, **self.usage})

    def test_real_memory_counter(self):
        command = [sys.executable, "-c", "import time; time.sleep(0.2)"]
        usage = diag.launch_usage(command, os.environ, 10)
        self.assertGreater(usage["peakMemoryBytes"], 0)
        self.assertGreaterEqual(usage["cpuMs"], 0)
        self.assertGreaterEqual(usage["elapsedMs"], 180)

    def test_timeout_stops_executable(self):
        command = [sys.executable, "-c", "import time; time.sleep(60)"]
        with self.assertRaisesRegex(ValueError, "timed out"):
            diag.launch_usage(command, os.environ, 0.05)

    def test_windows_cpu_uses_kernel_and_user_times_and_releases_handle(self):
        import ctypes

        kernel = Mock()
        kernel.OpenProcess.return_value = 17

        def memory(handle, counters, length):
            counters._obj.peak = 2048
            return True

        def times(handle, creation, exit_time, system, user):
            creation._obj.dwHighDateTime = 99
            exit_time._obj.dwHighDateTime = 100
            system._obj.dwHighDateTime = 1
            system._obj.dwLowDateTime = 20000
            user._obj.dwLowDateTime = 50000
            return True

        kernel.K32GetProcessMemoryInfo.side_effect = memory
        kernel.GetProcessTimes.side_effect = times
        child = Mock(pid=42)
        child.poll.side_effect = [None, 0]
        with patch.object(ctypes, "WinDLL", create=True, return_value=kernel):
            self.assertEqual(diag.windows_sampler()(child, float("inf")), (2048, (2**32 + 70000) / 10000))
        kernel.CloseHandle.assert_called_once()
        # A short-lived process can exit before Python is scheduled again.
        child.poll.side_effect = [0]
        with patch.object(ctypes, "WinDLL", create=True, return_value=kernel):
            self.assertEqual(diag.windows_sampler()(child, float("inf"))[0], 2048)
        self.assertEqual(kernel.CloseHandle.call_count, 2)

    @patch.dict(os.environ, CAP_TEST_SNAPSHOT="private", CAP_TEST_WINDOW="other")
    def test_sample_filters_renderer_data_and_environment(self):
        def launch(exe, env, timeout):
            self.assertNotIn("CAP_TEST_SNAPSHOT", env)
            self.assertEqual(env["CAP_TEST_WINDOW"], "target")
            self.assertTrue(Path(env["CAP_TEST_SCRIPT"]).is_file())
            path = Path(env["CAP_TEST_DIR"]) / "result.json"
            path.write_text(json.dumps({"readyMs": duration, "result": {"title": "private"}}))
            return self.usage
        with patch.object(diag, "launch_usage", side_effect=launch):
            duration = 20.5
            self.assertEqual(diag.sample("app", "target", 3), {"startupMs": duration, **self.usage})
            for duration in [-1, "secret", False, float("nan")]:
                with self.assertRaises(ValueError):
                    diag.sample("app", "target", 3)

    @patch.object(cli, "SYSTEM", "macos")
    def test_optional_launch_phases_are_allowlisted_and_consistent(self):
        phases = dict.fromkeys(diag.MAC_PHASES, 2)

        def launch(exe, env, timeout):
            result = {"readyMs": 12, "phasesMs": dict(phases, private=30)}
            (Path(env["CAP_TEST_DIR"]) / "result.json").write_text(json.dumps(result))
            return self.usage

        with patch.object(diag, "launch_usage", side_effect=launch):
            first = diag.sample("app", "target", 10)
            self.assertEqual(first["phasesMs"], phases)
            for bad in (3, True, "private", None, float("nan"), -1):
                phases["state"] = bad
                self.assertNotIn("phasesMs", diag.sample("app", "target", 10))
            phases.update(state=1, webview=3)
            second = diag.sample("app", "target", 10)
        with patch.object(diag, "measure", return_value=(10, [first, second])):
            self.invoke("profile", "--repeat", "2")
        result = json.loads(self.console.getvalue())
        self.assertEqual(result["medianPhasesMs"], dict(phases, state=1.5, webview=2.5))
        self.assertNotIn("private", self.console.getvalue())

    def test_native_iterations_check_every_step_and_limit_total(self):
        window = {"controls": [{"id": "status"}], "toolbar": [], "sidebar": [], "settings": []}
        script = self.project / "steps.json"
        script.write_text('[{"expect":{"status":"private"}}, {}]')
        states = [{"status": "private"}, {}] * 2

        def launch(exe, env, timeout):
            root = Path(env["CAP_TEST_DIR"])
            self.assertEqual(json.loads((root / "steps.json").read_text()), json.loads(script.read_text()) * 2)
            (root / "result.json").write_text(json.dumps({"readyMs": 4, "states": states}))
            return self.usage

        with patch.object(diag, "launch_usage", side_effect=launch) as run:
            self.assertEqual(diag.sample("app", "main", 5, script, window, 2), {"startupMs": 4, **self.usage})
            states[2] = {}
            with self.assertRaisesRegex(ValueError, "unexpected control"):
                diag.sample("app", "main", 5, script, window, 2)
            with self.assertRaisesRegex(ValueError, "128 steps"):
                diag.sample("app", "main", 5, script, window, 65)
            self.assertEqual(run.call_count, 2)

    @patch.object(diag, "local_crashes")
    @patch.object(diag, "measure")
    @patch.object(diag.http.client, "HTTPSConnection")
    def test_support_defaults_to_metadata_only(self, connection, measure, logs):
        self.config.update(name="Private", frontend="private", packages=["private"])
        (self.project / "capillary.json").write_text(json.dumps(self.config))
        with patch.object(diag.platform, "machine", return_value="private"):
            self.invoke("support")
        report = json.loads(self.report.read_bytes())
        self.assertEqual(report, {"schemaVersion": 1, "appId": "org.test.app", "version": "1.0.0",
                                  "platform": cli.SYSTEM, "sdkVersion": cli.VERSION, "renderer": "web",
                                  "releaseProfile": cli.DEFAULT_PROFILE, "architecture": "other"})
        if os.name != "nt":
            self.assertEqual(self.report.stat().st_mode & 0o777, 0o600)
        for option in ("--repeat", "--script", "--iterations", "--max-cpu-ms"):
            with self.assertRaisesRegex(ValueError, "require support --profile"):
                self.invoke("support", "--crashes", option, "1")
        with contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
            self.invoke("support", "--send", "https://collector.test")
        logs.assert_not_called()
        measure.assert_not_called()
        connection.assert_not_called()

    @patch.object(cli, "SYSTEM", "macos")
    @patch.object(diag.http.client, "HTTPSConnection")
    @patch.object(diag, "measure")
    def test_support_combines_only_aggregate_crashes_and_profile_on_budget_failure(self, measure, connection):
        script = self.project / "private.js"
        script.write_text("return 'private'")
        self.mac_log()
        self.mac_log("second")
        measure.return_value = 20, [{"startupMs": 1, **self.usage}]
        with patch.object(Path, "home", return_value=self.project), self.assertRaisesRegex(ValueError, "budget"):
            self.invoke("support", "--crashes", "--profile", "--script", str(script), "--iterations", "3",
                        "--repeat", "1", "--max-cpu-ms", "12", "--max-elapsed-ms", "199")
        measure.assert_called_once_with(self.project, 1, 30, script, 3)
        report = json.loads(self.report.read_bytes())
        self.assertEqual(report, json.loads(self.console.getvalue()))
        self.assertEqual(report["crashes"], {"status": "ok", "count": 2, "causes": {"SIGSEGV": 2}})
        self.assertEqual(report["profile"]["exceeded"], ["cpuMs", "elapsedMs"])
        self.assertTrue(report["profile"]["scripted"])
        for data in ("private", "2026-02-03", "1.2.3", str(self.project)):
            self.assertNotIn(data, self.console.getvalue())
        connection.assert_not_called()

    @patch.object(diag, "local_crashes", side_effect=OSError("private log path"))
    @patch.object(diag, "measure", side_effect=cli.Problem("private build path"))
    def test_partial_support_report_distinguishes_failures_from_empty_results(self, measure, logs):
        with self.assertRaises(ValueError) as failure:
            self.invoke("support", "--crashes", "--profile")
        self.assertNotIn("private", str(failure.exception) + self.console.getvalue())
        report = json.loads(self.report.read_bytes())
        self.assertEqual(report["crashes"], {"status": "unavailable"})
        self.assertEqual(report["profile"], {"status": "failed"})
        logs.side_effect = None
        logs.return_value = []
        self.invoke("support", "--crashes")
        self.assertEqual(json.loads(self.report.read_bytes())["crashes"], {"status": "ok", "count": 0, "causes": {}})

    @patch.object(cli, "SYSTEM", "macos")
    def test_bounded_report_and_log_reads(self):
        old = {"date": "2025-01-01", "cause": "unknown"}
        recent = {"date": "2026-01-01", "cause": "SIGABRT"}
        with patch.object(diag, "mac_crashes", return_value=iter([old] * 120 + [recent])):
            self.invoke("support", "--crashes")
        original = self.report.read_bytes()
        self.assertEqual(json.loads(original)["crashes"]["causes"], {"unknown": 99, "SIGABRT": 1})
        with patch.object(diag, "MAX_REPORT", 1), self.assertRaisesRegex(ValueError, "64 KiB"):
            self.invoke("support")
        self.assertEqual(self.report.read_bytes(), original)
        with patch.object(diag, "MAX_INPUT", 100):
            self.assertEqual(diag.read_log(sys.executable, "-c", "print(123, end='')"), b"123")
            with self.assertRaisesRegex(ValueError, "8 MiB"):
                diag.read_log(sys.executable, "-c", "print('x' * 1000000)")
            with self.assertRaises(ValueError):
                diag.read_bounded(self.report)

    def mac_log(self, suffix="1", app_id="org.test.app", signal="SIGSEGV", version="1.2.3"):
        folder = self.project / "Library/Logs/DiagnosticReports"
        folder.mkdir(parents=True, exist_ok=True)
        header = {"timestamp": "2026-02-03 12:34:56.00 +0000", "bug_type": "309", "name": "private"}
        body = {"bundleInfo": {"CFBundleIdentifier": app_id, "CFBundleShortVersionString": version},
                "procPath": "/Users/private/Documents", "exception": {"signal": signal, "type": "private"},
                "threads": [{"frames": [{"symbol": "private"}]}]}
        (folder / f"My App-{suffix}.ips").write_text(json.dumps(header) + "\n" + json.dumps(body))
        return folder

    @patch.object(cli, "SYSTEM", "macos")
    @patch.object(diag.http.client, "HTTPSConnection")
    def test_mac_identity_filter_and_no_upload_by_default(self, connection):
        folder = self.mac_log()
        self.mac_log("2", app_id="other.app")
        self.mac_log("3", version="private", signal="private")
        (folder / "My App-malformed.ips").write_bytes(b"\xff")
        (folder / "My App-partial.ips").write_text('{"bug_type":"309"}\n{}')
        with patch.object(Path, "home", return_value=self.project):
            self.invoke("crashes")
        connection.assert_not_called()
        result = json.loads(self.report.read_bytes())
        self.assertEqual(json.loads(self.console.getvalue()), result)
        self.assertEqual(set(result), {"platform", "appId", "crashes"})
        self.assertCountEqual(result["crashes"], [{"date": "2026-02-03", "cause": "SIGSEGV", "version": "1.2.3"},
                                                   {"date": "2026-02-03", "cause": "unknown"}])

    @patch.object(cli, "SYSTEM", "macos")
    @patch.object(diag.http.client, "HTTPSConnection")
    def test_explicit_post_matches_local_file(self, connection):
        self.mac_log()
        client = connection.return_value
        client.getresponse.return_value.status = 204
        with patch.object(Path, "home", return_value=self.project):
            self.invoke("crashes", "--send", "https://reports.example.test:443/v1/log")
        connection.assert_called_once_with("reports.example.test", 443, timeout=10)
        client.request.assert_called_once_with("POST", "/v1/log", body=self.report.read_bytes(),
                                               headers={"Content-Type": "application/json"})
        self.assertNotIn(b"private", self.report.read_bytes())
        client.close.assert_called_once()

    @patch.object(cli, "SYSTEM", "macos")
    @patch.object(diag.http.client, "HTTPSConnection")
    def test_no_empty_submissions_or_redirects(self, connection):
        with patch.object(Path, "home", return_value=self.project):
            self.invoke("crashes", "--send", "https://collector.test")
            connection.assert_not_called()
            self.mac_log()
            connection.return_value.getresponse.return_value.status = 307
            with self.assertRaisesRegex(ValueError, "307"):
                self.invoke("crashes", "--send", "https://collector.test")
        self.assertEqual(connection.return_value.request.call_count, 1)

    @patch.object(diag.http.client, "HTTPSConnection")
    def test_reject_unsafe_destinations(self, connection):
        for url in ("http://collector.test", "https://user@collector.test", "https://collector.test?token=secret",
                    "https://collector.test#fragment", "https://collector.test:0", "https://collector.test/\na"):
            with self.subTest(url=url), self.assertRaises(ValueError):
                self.invoke("crashes", "--send", url)
        connection.assert_not_called()

    @patch.object(diag, "read_log")
    def test_windows_events(self, read):
        xml = """<Event xmlns='http://schemas.microsoft.com/win/2004/08/events/event'>
        <System><TimeCreated SystemTime='2026-10-01T16:22:15.235Z'/></System>
        <EventData><Data Name='AppName'>My App.exe</Data><Data Name='AppVersion'>1.2.3.4</Data>
        <Data>0</Data><Data>private.dll</Data><Data>1</Data><Data>0</Data>
        <Data Name='ExceptionCode'>0xC0000005</Data><Data Name='AppPath'>C:\\private\\My App.exe</Data>
        </EventData></Event>"""
        read.return_value = ("\ufeff" + xml + xml.replace("My App.exe", "Other.exe")).encode("utf-16-le")
        self.assertEqual(list(diag.windows_crashes(self.config)),
                         [{"date": "2026-10-01", "cause": "access violation", "version": "1.2.3.4"}])
        self.assertIn("EventID=1000", read.call_args.args[3])

    @patch.object(os, "getuid", return_value=77, create=True)
    @patch.object(diag, "read_log")
    def test_linux_journal_metadata_only(self, read, uid):
        item = {"COREDUMP_EXE": "/private/My App", "COREDUMP_SIGNAL": "6", "__REALTIME_TIMESTAMP": "1000000"}
        read.return_value = (json.dumps(item) + "\n{\n" + json.dumps(dict(item, COREDUMP_EXE="/Other"))).encode()
        self.assertEqual(list(diag.linux_crashes(self.config)), [{"date": "1970-01-01", "cause": "SIGABRT"}])
        self.assertIn("COREDUMP_UID=77", read.call_args.args)
        self.assertIn("--output-fields=COREDUMP_EXE,COREDUMP_SIGNAL", read.call_args.args)


if __name__ == "__main__":
    unittest.main()
