"""Offline catalog, install and template checks. Set CAPILLARY_TEST_REGISTRY=1 for host smoke."""
import contextlib
import hashlib
import io
import json
import os
from pathlib import Path
import shutil
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import cli
import registry


class PublicRegistryTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(prefix="capillary-public-")
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        self.app = self.root / "Reader"
        self.index = self.root / "registry/index.json"
        shutil.copytree(registry.INDEX.parent, self.index.parent)
        self.catalog = json.loads(self.index.read_bytes())
        self.command("new", self.app)
        self.manifest = self.app / "capillary.json"
        self.original = self.manifest.read_bytes()

    def command(self, *args, error=None):
        if args[0] in ("smoke", "test"):
            self.assertEqual(cli.main(list(map(str, args))), 0)
            return
        with contextlib.redirect_stdout(io.StringIO()) as out, contextlib.redirect_stderr(io.StringIO()) as err:
            result = cli.main(list(map(str, args)))
        if error:
            self.assertEqual(result, 1, args)
            self.assertIn(error, err.getvalue())
        else:
            self.assertEqual(result, 0, err.getvalue())
        return out.getvalue()

    def install(self, name, *options, **kwargs):
        return self.command("registry", "install", name + "@1.1.0", self.app, "--trust", *options, **kwargs)

    def test_catalog_compatibility_and_reproducible_template_entries(self):
        with patch("subprocess.Popen", side_effect=AssertionError("registry ran a command")):
            listing = json.loads(self.command("registry", "list", "--kind", "plugin", "--json"))
            self.assertEqual(listing["templates"], [])
            self.assertEqual({entry["name"] for entry in listing["plugins"]},
                             {"sqlite", "auth", "notifications", "tray", "files"})
            self.command("registry", "check")
            for entry in self.catalog["templates"]:
                folder = self.index.parent / "templates" / entry["name"] / entry["version"]
                args = [flag for p in entry["platforms"] for flag in ("--platform", p)]
                built = self.command("registry", "template-entry", folder, "--author", entry["author"],
                                     "--description", entry["description"], *args)
                self.assertEqual(json.loads(built), entry)
                (folder / "install.sh").touch()
                self.command("registry", "template-entry", folder, "--author", entry["author"],
                             "--description", entry["description"], *args, error="Unexpected template")
            self.index.write_text(json.dumps({"format": 1, "packages": self.catalog["packages"]}))
            self.command("registry", "check", "--index", self.index)

    def test_plugins_preserve_grants_and_allowlists(self):
        main = self.app / "src/main.blood"
        before = main.read_bytes()
        self.command("add", "http", self.app, "--host", "example.com")
        self.command("add", "tray", self.app, "--menu", "reset")
        for entry in self.catalog["plugins"]:
            name = entry["name"]
            options = {"auth": ["--host", "AUTH.Example.com"], "tray": ["--menu", "reset"]}.get(name, [])
            hint = self.install(name, *options)
            for permission in entry["permissions"]:
                self.assertIn(permission, hint)
            self.command("registry", "verify", name + "@1.1.0", self.app)
            self.install(name, *options, error="overwrite")
        self.assertEqual(main.read_bytes(), before)
        config = cli.config_for(self.app)
        self.assertEqual(config["services"], {"sqlite": True, "http": ["example.com", "auth.example.com"],
                                              "secure": True, "fs": True})
        self.assertEqual(config["desktop"], {"notifications": True, "tray": {"title": "Reader", "items": ["reset"]}})
        self.command("remove", "tray", self.app)
        self.command("registry", "verify", "tray@1.1.0", self.app, error="desktop.tray")
        (self.app / "web/capillary-plugins/auth/index.js").write_text("changed")
        self.command("registry", "verify", "auth@1.1.0", self.app, error="SHA-256")

    def test_requires_review_and_explicit_options_and_rolls_back_on_error(self):
        self.command("registry", "install", "files@1.1.0", self.app, error="--trust")
        self.install("auth", error="--host")
        self.install("auth", "--host", "*.example.com", error="HTTP host")
        self.install("tray", error="--menu")
        self.install("files", "--menu", "reset", error="--menu")
        self.install("files", "--host", "x.com", error="--host")
        self.command("add", "fs", self.app, "--menu", "reset", error="--menu")
        with patch.object(Path, "replace", side_effect=OSError("read only")):
            self.install("sqlite", error="read only")
        self.assertEqual(self.manifest.read_bytes(), self.original)
        self.assertFalse((self.app / "web/capillary-plugins/sqlite").exists())

    def test_custom_frontend_and_linked_destination(self):
        self.manifest.write_text(json.dumps({**json.loads(self.original), "frontend": "ui/dist"}))
        self.install("sqlite")
        self.assertTrue((self.app / "ui/dist/capillary-plugins/sqlite/index.js").is_file())
        self.command("registry", "verify", "sqlite@1.1.0", self.app)
        if os.name != "nt":
            (self.app / "ui/dist/capillary-plugins/files").symlink_to(self.root)
            self.install("files", error="links")

    def test_rejects_arbitrary_settings_paths_and_duplicate_names(self):
        for kind, fields in [
            ("plugins", {"settings": ["services.process"]}), ("plugins", {"permissions": []}),
            ("plugins", {"name": "unregistered"}), ("plugins", {"platforms": ["other"]}),
            ("templates", {"author": "<script>"}), ("templates", {"name": "paging"}),
        ]:
            data = json.loads(registry.INDEX.read_bytes())
            data[kind][0].update(fields)
            self.index.write_text(json.dumps(data))
            self.command("registry", "list", "--index", self.index, error="Capillary:")
        for path in ("web/../../foo.js", "web/nul.css", "tests/setup.js", "src/workspace.blood",
                     "web/.hidden.js", "web/other\\bad.js", "package.json", "install.py"):
            data = json.loads(registry.INDEX.read_bytes())
            data["templates"][0]["files"][path] = "0" * 64
            self.index.write_text(json.dumps(data))
            self.command("registry", "list", "--index", self.index, error="Capillary:")

    def test_templates_checked_before_writing_and_never_run_hooks(self):
        dest = self.root / "New App"
        args = ["registry", "new", "scratchpad@1.0.0", dest]
        self.command(*args, error="--trust")
        self.command(*args, "--trust", "--id", "invalid", error="reverse DNS")
        source = self.index.parent / "templates/scratchpad/1.0.0/web/main.js"
        source.write_text("modified")
        self.command(*args, "--trust", "--index", self.index, error="SHA-256")
        self.assertFalse(dest.exists())
        with patch("subprocess.Popen", side_effect=AssertionError("registry ran a command")):
            self.command(*args, "--trust", "--id", "dev.reader.pad", "--name", "Pad")
            self.command(*args, "--trust", error="overwrite")
        self.assertEqual(cli.config_for(dest)["id"], "dev.reader.pad")
        self.assertIn('title: "Pad"', (dest / "src/main.blood").read_text())
        self.assertIn("<title>Pad</title>", (dest / "web/index.html").read_text())
        self.assertTrue((dest / "capillary.d.ts").exists())
        self.assertFalse((dest / ".capillary").exists())

    def test_https_fetches_only_pinned_files_beside_the_index(self):
        base = "https://example.test/main/registry/"
        digest = hashlib.sha256(self.index.read_bytes()).hexdigest()
        options = ["--index", base + "index.json", "--sha256", digest]

        def response(url, timeout):
            self.assertTrue(url.startswith(base))
            result = io.BytesIO((self.index.parent / url[len(base):]).read_bytes())
            result.status = 200
            return result

        with patch.object(registry, "build_opener") as opener:
            opener.return_value.open.side_effect = response
            self.install("files", *options)
            self.command("registry", "new", "focus@1.0.0", self.root / "Timer", "--trust", *options)
            (self.index.parent / "plugins/sqlite/1.1.0/index.js").write_text("changed")
            self.install("sqlite", *options, error="SHA-256")
            self.assertNotIn("sqlite", cli.config_for(self.app)["services"])

    @unittest.skipUnless(os.getenv("CAPILLARY_TEST_REGISTRY") == "1", "requires desktop build tools")
    def test_live_templates(self):
        for entry in self.catalog["templates"]:
            project = self.root / entry["name"]
            self.command("registry", "new", entry["name"] + "@" + entry["version"], project, "--trust")
            self.command("test", project)
            self.command("smoke", project, "--minimum", "--appearance", "light")

    @unittest.skipUnless(os.getenv("CAPILLARY_TEST_REGISTRY") == "1" and cli.SYSTEM in ("macos", "windows"),
                         "requires a macOS or Windows desktop")
    def test_live_plugins(self):
        for name in ("sqlite", "files", "notifications"):
            self.install(name)
        self.install("tray", "--menu", "reset")
        self.install("auth", "--host", "auth.example.com")
        src = self.app / "src/main.blood"
        src.write_text(src.read_text().replace('"reset" => state.count = 0',
            '"reset" => { state.count = 0\n ui.emit("main", "tray", req.name) }'))
        web = self.app / "web"
        (web / "index.html").write_text('<!doctype html><script type="module" src="main.js"></script>')
        (web / "main.js").write_text("""
import {documents} from "./capillary-plugins/sqlite/index.js";
import {records} from "./capillary-plugins/files/index.js";
import {notifier} from "./capillary-plugins/notifications/index.js";
import {onTray} from "./capillary-plugins/tray/index.js";
import {auth} from "./capillary-plugins/auth/index.js";
onTray({reset() { window.resetSeen = true; }});
try {
  window.integration = {documents, files: records("drafts"), notify: notifier(), session: auth("auth.example.com")};
} catch (error) { window.pluginError = error.message; }
""")
        script = self.app / "tests/smoke.js"
        script.write_text("""
for (let i = 0; i < 100 && !window.integration; i++) await new Promise(resolve => setTimeout(resolve, 20));
if (window.pluginError) throw new Error(window.pluginError);
const {documents, files, notify, session} = window.integration;
for (const operation of [documents("test"), files.read("one"), notify("Test"), session.signedIn()]) {
  const code = await operation.then(() => "allowed", error => error.code);
  if (code !== "forbidden") throw new Error("Missing grant returned " + code);
}
return {denied: true};
""")
        self.command("smoke", self.app)
        src.write_text(src.read_text().replace("commands:", "permissions: [.SQLite, .FileSystem, .Notifications]\n commands:"))
        script.write_text("""
for (let i = 0; i < 100 && !window.integration; i++) await new Promise(resolve => setTimeout(resolve, 20));
if (window.pluginError) throw new Error(window.pluginError);
const {documents, files, notify} = window.integration;
const collection = await documents("editor's notes");
const id = "O'Brien";
await collection.set(id, {title: "old"});
await collection.set(id, {title: "new"});
await files.write("one", await collection.get(id));
if ((await files.read("one")).title !== "new") throw new Error("Lost JSON");
await files.remove("one");
await collection.remove(id);
if (await collection.get(id) !== undefined || await files.read("one") !== undefined) throw new Error("Delete failed");
await notify("Smoke delivery suppressed");
await capillaryTest.menu("reset");
for (let i = 0; i < 100 && !window.resetSeen; i++) await new Promise(resolve => setTimeout(resolve, 20));
if (!window.resetSeen) throw new Error("No menu action");
return {plugins: true};
""")
        self.command("smoke", self.app)


if __name__ == "__main__":
    unittest.main()
