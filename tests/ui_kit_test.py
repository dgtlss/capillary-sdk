"""Offline installation tests for the additive UI command."""
import contextlib
import io
import json
from pathlib import Path
import shutil
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import cli
import ui_kit


class UIKitTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        self.project = self.root / "Example Project"
        self.project.mkdir()
        shutil.copyfile(cli.DEFAULT / "capillary.json", self.project / "capillary.json")
        self.web = self.project / "web"
        self.web.mkdir()
        self.dest = self.web / "capillary-ui"

    def ui(self, *args, success=True):
        with contextlib.redirect_stdout(io.StringIO()) as out, contextlib.redirect_stderr(out):
            result = cli.main(["ui", *map(str, args)])
        self.assertEqual(result, 0 if success else 1, out.getvalue())
        return out.getvalue()

    def test_list_describes_the_installable_sources_without_a_project(self):
        with patch.object(Path, "cwd", return_value=self.root):
            groups = json.loads(self.ui("list", "--json"))
            output = self.ui("list")
        names = [name for group in groups.values() for name in group]
        self.assertEqual(len(names), len(set(names)))
        expected = {p.stem for p in (cli.ROOT / "ui").glob("*.css")} - {"ui", "field"}
        self.assertEqual(set(names), expected)
        for name in names:
            self.assertIn(name, output)
        self.assertFalse(self.dest.exists())

    def test_legacy_install_repeat_and_extend(self):
        self.ui(self.project)
        self.assertEqual({p.name for p in self.dest.iterdir()}, {"ui.js", "ui.d.ts", "ui.css"})
        self.ui(self.project, success=False)
        self.ui("add", "form", "sidebar", "--project", self.project)
        before = (self.dest / "form.js").stat().st_mtime_ns
        self.ui("add", "--project", self.project, "form", "form")
        self.assertEqual((self.dest / "form.js").stat().st_mtime_ns, before)
        self.assertEqual(len(list(self.dest.iterdir())), 9)

    def test_all_components_current_directory_and_custom_frontend(self):
        (self.project / "capillary.json").write_text(
            '{"name":"App","id":"local.dev.app","version":"0.1.0","frontend":"client/dist"}')
        root = self.project / "client/dist"
        root.mkdir(parents=True)
        with patch.object(Path, "cwd", return_value=self.project):
            self.ui("add", *ui_kit.COMPONENTS)
        for component in ("ui", "field", *ui_kit.COMPONENTS):
            for ext in (".css", ".js", ".d.ts"):
                name = component + ext
                self.assertEqual((root / "capillary-ui" / name).read_bytes(), (cli.ROOT / "ui" / name).read_bytes())
        self.assertFalse(self.dest.exists())

    def test_basics_expansion_and_shared_field_dependency(self):
        self.ui("add", "button", "--project", self.project)
        self.assertFalse((self.dest / "field.js").exists())
        output = self.ui("add", "basics", "button", "--project", self.project)
        self.assertIn("ui.js, field.js, button.js", output)
        self.ui("add", "basics", "--project", self.project)
        self.assertEqual({p.name for p in self.dest.iterdir()},
                         {f"{name}.{ext}" for name in ("ui", "field", *ui_kit.BASICS)
                          for ext in ("css", "js", "d.ts")})

    def test_field_dependency_conflict_is_atomic(self):
        self.ui("add", "input", "--project", self.project)
        (self.dest / "field.js").write_text("custom")
        self.ui("add", "basics", "--project", self.project, success=False)
        self.assertEqual((self.dest / "field.js").read_text(), "custom")
        self.assertFalse((self.dest / "button.css").exists())

    def test_collections_and_unstyled_install(self):
        self.ui("add", "overlays", "dialog", "theme", "--unstyled", "--project", self.project)
        self.assertEqual({p.name for p in self.dest.iterdir()},
                         {f"{name}.{ext}" for name in ("ui", "design", *ui_kit.GROUPS["Overlays"])
                          for ext in ("js", "d.ts")})
        self.ui("add", "dialog", "--project", self.project)
        self.assertTrue((self.dest / "dialog.css").is_file())
        self.assertFalse((self.dest / "popover.css").exists())

    def test_icons_are_individual_and_refuse_overwriting(self):
        self.ui("add", "icon/../x", "--project", self.project, success=False)
        self.assertFalse(self.dest.exists())
        self.ui("add", "icon/search", "--project", self.project)
        search = self.dest / "icons/search.svg"
        self.assertEqual(list(search.parent.iterdir()), [search])
        self.assertTrue((self.dest / "icon.js").is_file())
        search.write_text("modified")
        self.ui("add", "icon", "--project", self.project, success=False)
        self.assertEqual(list(search.parent.iterdir()), [search])
        self.assertEqual(search.read_text(), "modified")

    def test_invalid_names_and_local_edits_abort_the_whole_add(self):
        for names in [[], ["chart", "../ui"], ["x"], ["form", "form.js"]]:
            self.ui("add", *names, "--project", self.project, success=False)
            self.assertFalse(self.dest.exists())
        self.ui("add", "sidebar", "--project", self.project)
        (self.dest / "sidebar.d.ts").write_text("custom")
        self.ui("add", "chart", "sidebar", "--project", self.project, success=False)
        self.assertEqual((self.dest / "sidebar.d.ts").read_text(), "custom")
        self.assertFalse((self.dest / "chart.css").exists())

    def test_refuses_directory_and_file_links(self):
        outside = self.root / "outside"
        outside.mkdir()
        try:
            self.dest.symlink_to(outside, target_is_directory=True)
        except OSError:
            self.skipTest("Symlinks are unavailable")
        self.ui("add", "sidebar", "--project", self.project, success=False)
        self.assertEqual(list(outside.iterdir()), [])
        self.dest.unlink()
        self.dest.mkdir()
        (self.dest / "form.js").symlink_to(outside / "new.js")
        self.ui("add", "form", "--project", self.project, success=False)
        self.assertFalse((outside / "new.js").exists())
        self.assertFalse((self.dest / "ui.js").exists())

    def test_vite_adapters_and_source_directories(self):
        for framework in ("react", "vue", "solid", "svelte", "vanilla"):
            with self.subTest(framework=framework):
                app = self.root / framework
                shutil.copytree(cli.ROOT / "templates" / framework, app,
                                ignore=shutil.ignore_patterns("node_modules", ".capillary"))
                output = self.ui("add", "chart", "--project", app)
                self.assertIn(f"({framework})", output)
                self.assertFalse((app / "web/capillary-ui").exists())
                folder = app / "ui/capillary-ui"
                self.assertTrue((folder / "chart.js").is_file())
                if framework != "vanilla":
                    for ext in (".js", ".d.ts"):
                        self.assertTrue((folder / (framework + ext)).is_file())
        self.ui("add", "chart", "--framework", "vue", "--project", self.project)
        self.assertTrue((self.dest / "vue.js").is_file())


if __name__ == "__main__":
    unittest.main()
