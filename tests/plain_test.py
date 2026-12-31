"""Portable validation tests for the native renderer, without a display or Blood install."""
import argparse
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import cli
import plain
import windows_deps


class PlainTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.script = self.root / "script.json"
        self.window = dict(id="main", visible=True, toolbar=[], sidebar=[], settings=[], controls=[
            dict(id="go", kind="button", enabled=True, items=[]),
            dict(id="off", kind="button", enabled=False, items=[]),
            dict(id="text", kind="text", enabled=True, items=[]),
            dict(id="choice", kind="select", enabled=True, items=["A", "a"]),
            dict(id="unit", kind="dropdown", enabled=True, items=["cm", "in"]),
            dict(id="scale", kind="slider", enabled=True, items=[]),
            dict(id="fill", kind="progress", enabled=True, items=[]),
            dict(id="result", kind="label", enabled=True, items=[]),
            dict(id="list", kind="list", enabled=True, items=["A", "a"], submit="go"),
            dict(id="notes", kind="editor", enabled=True, items=[]),
            dict(id="preview", kind="memo", enabled=True, items=[]),
            dict(id="title", kind="heading", enabled=True, items=[]),
            dict(id="search", kind="search", enabled=True, items=[], submit="go"),
        ])

    def test_renderer_is_explicit_and_incompatible_with_web_integrations(self):
        app = dict(name="Test", id="local.capillary.test", version="1.0.0", renderer="native")
        self.assertEqual(cli.validate(app), app)
        for item in ({"renderer": "typo"}, {"frontend": "assets"}, {"desktop": {}}):
            with self.subTest(item=item), self.assertRaises(cli.Problem):
                cli.validate({**app, **item})
        for fields in ({"controls": []}, {"commands": ["invoke"]}, {"permissions": ["Window"]}):
            with self.subTest(fields=fields), self.assertRaises(cli.Problem):
                plain.validate({"windows": [{**self.window, **fields}]}, cli.Problem)

    def test_rejects_invalid_actions_before_launch(self):
        for step in [
            {"control": "fill", "value": "10"}, {"control": "unit", "value": "CM"},
            {"control": "unit", "key": "left"}, {"control": "scale", "key": "up"},
            {"control": "scale", "value": "5", "key": "right"}, {"key": "right"},
            *({"control": "scale", "value": value} for value in
              (0, "", "01", " 2", "-1", "+1", "101", "2.5", "١", "1e1")),
            {"control": "missing"}, {"control": "off"}, {"control": "result", "value": "fake"},
            {"control": "choice", "value": "B"}, {"control": "text", "value": "💧" * 1025},
            {"control": "text", "value": "\x00"}, {"control": "text", "value": "a\nb"},
            {"control": "text"}, {"control": "go", "value": "yes"}, {"expect": {"missing": "no"}},
            {"value": "orphan"}, {"typo": "go"},
            {"control": "list", "value": "B"}, {"control": "list", "key": "left"},
            {"control": "list", "key": "enter", "value": "A"}, {"control": "text", "key": "enter"},
            {"control": "preview", "value": "x"}, {"control": "title", "value": ""},
            {"control": "notes", "key": "enter"}, {"control": "notes", "value": "a\r\nb"},
            {"control": "notes", "value": "💧" * 1025}, {"control": "notes", "value": "a\0b"},
        ]:
            self.script.write_text(json.dumps([step]))
            with self.subTest(step=step), self.assertRaises(cli.Problem):
                plain._steps(self.script, self.window, cli.Problem)

    def test_native_list_multiline_and_keyboard_steps(self):
        steps = [
            {"control": "list", "value": "a"}, {"control": "list", "key": "enter"},
            {"control": "notes", "value": "a\nb", "expect": {"preview": "a\nb"}},
            {"control": "notes", "value": "💧" * 1024}, {"control": "search", "key": "enter"},
        ]
        self.script.write_text(json.dumps(steps))
        self.assertEqual(plain._steps(self.script, self.window, cli.Problem), steps)

    def test_native_form_choices_positions_and_read_only_expectations(self):
        steps = [{"control": "unit", "value": "cm"}, {"control": "scale", "key": "left"}]
        steps += [{"control": "scale", "value": str(n), "expect": {"fill": str(n)}} for n in range(101)]
        self.script.write_text(json.dumps(steps))
        self.assertEqual(plain._steps(self.script, self.window, cli.Problem), steps)
        with self.assertRaisesRegex(cli.Problem, "Window.controls"):
            cli.check_declarations({}, {"windows": [self.window]})

    def test_reports_mismatched_result_and_does_not_reuse_a_previous_run(self):
        args = argparse.Namespace(window=None, script=self.script, snapshot=None, appearance=None,
                                  report=None, minimum=False, timeout=5, repeat=2)
        self.script.write_text('[{"control":"go","expect":{"result":"new"}}]')
        directories = []

        def fake(exe, *flags, **kw):
            if flags == ("--capillary-describe",):
                return json.dumps({"windows": [self.window]})
            root = Path(kw["env"]["CAP_TEST_DIR"])
            directories.append(root)
            result = root / "result.json"
            self.assertFalse(result.exists())
            result.write_text(json.dumps({"readyMs": 1, "states": [{"result": "new" if len(directories) == 1 else "old"}]}))

        with patch("builtins.print"), self.assertRaisesRegex(cli.Problem, "expected 'new', got 'old'"):
            plain.smoke(fake, self.root / "Test", args, cli.Problem)
        self.assertEqual(len(set(directories)), 2)
        self.assertFalse(any(d.exists() for d in directories))

    def test_host_builds_never_request_browser_dependencies(self):
        native = cli.ROOT / "native"
        for platform in ("darwin", "linux", "win32"):
            run = Mock(return_value="-I/usr/include/gtk-3.0 -lgtk-3")
            with self.subTest(platform=platform), patch.object(plain.sys, "platform", platform), \
                    patch.object(plain.native_cache, "objects", return_value=None), \
                    patch.object(plain.shutil, "copyfile"), patch("windows_deps.download"), \
                    patch("windows_deps.dependencies", side_effect=AssertionError("unexpected SDK")), \
                    patch.dict(plain.os.environ, CAPILLARY_CACHE=str(self.root)):
                header = self.root / ("json-" + windows_deps.JSON) / "json.hpp"
                header.parent.mkdir(exist_ok=True)
                header.touch()
                host_opt = "/O2" if platform == "win32" else "-O3"
                plain.compile_host(run, native, self.root, self.root / "app", "release", host_opt=host_opt)
                for call in run.call_args_list:
                    if call.args[0] in ("clang", "clang++", "cl.exe"):
                        self.assertIn(host_opt, call.args)
                commands = str(run.call_args_list).lower()
                self.assertNotIn("webkit", commands)
                self.assertNotIn("webview", commands)
                self.assertIn("runtime.c", commands)
                self.assertIn("plain/", commands.replace("\\\\", "/"))
