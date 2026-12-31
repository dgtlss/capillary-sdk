"""Offline tests for the generated reference and portable SDK."""
import argparse
import base64
from html.parser import HTMLParser
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
from urllib.parse import unquote, urlsplit
import zipfile

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "tools"), str(ROOT / "site")]
import cli
import generate
import sdk


class Page(HTMLParser):
    def __init__(self, text):
        super().__init__()
        self.ids = []
        self.targets = []
        self.scripts = []
        self.resources = []
        self.policy = ""
        self.feed(text)
        self.inline = re.findall(r"<(style|script)>(.*?)</\1>", text, re.S)

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if "id" in attrs:
            self.ids.append(attrs["id"])
        for name in ("src", "href"):
            if name in attrs:
                self.targets.append(attrs[name])
        if tag == "script":
            self.scripts.append(attrs.get("src"))
        if tag == "meta" and attrs.get("http-equiv") == "Content-Security-Policy":
            self.policy = attrs["content"]
        if tag != "a":
            self.resources.extend(attrs[k] for k in ("src", "href") if k in attrs)


class DocsTests(unittest.TestCase):
    def test_real_guides_search_index_images_and_anchors(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            generate.build(out, cli.VERSION)
            pages = {p.name: Page(p.read_text(encoding="utf-8")) for p in out.glob("*.html")}
            self.assertIn("index.html", pages)
            self.assertIn("example-ink.html", pages)
            for guide in (ROOT / "docs").glob("*.md"):
                self.assertIn(guide.stem + ".html", pages)
            index = (out / "search.js").read_text(encoding="utf-8")
            rows = json.loads(index.removeprefix("const pages = ").strip().removesuffix(";"))
            self.assertEqual(set(pages), {row[0].split("#")[0] for row in rows})
            self.assertTrue(any("sdk package" in body for _, _, _, _, body in rows))
            self.assertIn("blood.html#native-blood-services", [row[0] for row in rows])
            self.assertTrue((out / "docs/images/ink.png").is_file())
            book = pages["index.html"]
            self.assertNotIn("'self'", book.policy)
            self.assertTrue(any(uri.startswith("data:image/webp;") for uri in book.resources))
            for resource in book.resources:
                mime, data = resource.split(",", 1)
                self.assertIn(mime, {"data:image/svg+xml;base64", "data:image/png;base64", "data:image/webp;base64"})
                self.assertTrue(base64.b64decode(data, validate=True))
            for href, *_ in rows:
                filename, _, anchor = href.partition("#")
                key = Path(filename).stem
                fragment = (key + ":" if key != "index" else "") + anchor if anchor else "guide-" + key
                self.assertIn(fragment, book.ids)
            for name, page in pages.items():
                self.assertEqual(len(page.ids), len(set(page.ids)), name)
                self.assertEqual(page.scripts, [None] if page is book else ["search.js", None])
                self.assertEqual([tag for tag, _ in page.inline], ["style", "script"])
                for tag, text in page.inline:
                    self.assertIn(f"{tag}-src '{generate.digest(text)}'", page.policy)
                for target in page.targets:
                    if target.startswith("data:image/"):
                        self.assertIn(target, page.resources)
                        continue
                    link = urlsplit(target)
                    if link.scheme == "https":
                        self.assertNotIn(target, page.resources)
                        continue
                    if page is book:
                        self.assertTrue(target.startswith("#"), target)
                    dest = unquote(link.path) or name
                    self.assertFalse(link.netloc or link.scheme or dest.startswith("/") or ".." in dest, target)
                    self.assertTrue((out / dest).is_file(), target)
                    if link.fragment:
                        self.assertIn(unquote(link.fragment), pages[dest].ids, f"{name} → {target}")

    def test_renderer_only_emits_trusted_markup_and_local_images(self):
        with tempfile.TemporaryDirectory() as tmp:
            renderer = generate.Markdown(ROOT / "README.md", {}, Path(tmp))
            blocks = renderer.render(
                '# Title\n## A & B\n## A & B\n<script>alert(1)</script>\n'
                '[x](javascript:alert) [y](//example.net/x) [z](data:text/html,hello)\n'
                '![remote](https://example.net/unsafe.png) ![escape](../escape.png)\n'
                '<img src="docs/images/ink.png" alt="ok" onerror="alert(2)">\n'
                '```html\n</code><script>alert(3)</script>\n```\n')
            html = "".join(blocks)
            page = Page(html)
            self.assertFalse(page.scripts)
            self.assertEqual(page.targets, ["docs/images/ink.png"])
            self.assertNotIn("onerror", html)
            self.assertIn("&lt;script&gt;", html)
            self.assertEqual(len(set(page.ids)), 3)


@unittest.skipUnless(shutil.which("git"), "packaging requires Git")
class SdkTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        # Isolate fixture Git commands even when the surrounding build uses a temporary index.
        env = patch.dict(os.environ)
        env.start()
        self.addCleanup(env.stop)
        for name in ("GIT_DIR", "GIT_INDEX_FILE", "GIT_WORK_TREE"):
            os.environ.pop(name, None)
        self.git("init", "--quiet")
        for name in sdk.REQUIRED:
            local = self.root / name
            local.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(ROOT / name, local)
        self.includes = ["benchmarks/tauri/src-tauri/Cargo.lock", "benchmarks/tauri/src-tauri/src/main.rs",
                         "netkit/main.go", "examples/pulse/README.md", "tests/migrate/main.cjs", "site/previews/test.webp"]
        self.excludes = ["examples/pulse/.capillary/cache.json", "benchmarks/node_modules/vendor/index.js",
                         "benchmarks/tauri/target/config.json", "build/site/index.html", "tools/.env",
                         "studio/private.key", ".github/workflows/build.yml", "notes/secret.txt"]
        for name in self.includes + self.excludes:
            local = self.root / name
            local.parent.mkdir(parents=True, exist_ok=True)
            local.write_bytes(b"staged")
        self.git("add", "--force", ".")
        self.git("update-index", "--chmod=+x", "capillary")

    def git(self, *args):
        subprocess.run(["git", *args], cwd=self.root, check=True)

    def package(self):
        return sdk.package(self.root, self.root / "out", cli.VERSION)

    def test_package_requires_all_files_for_the_advertised_controls(self):
        self.git("rm", "--cached", "--quiet", "ui/tabs.d.ts")
        with self.assertRaisesRegex(ValueError, "ui/tabs.d.ts"):
            self.package()

    def test_sdk_bump_is_independent_of_apps_and_history(self):
        original = {name: (self.root / name).read_bytes() for name in sdk.VERSION_FIELDS}
        app = self.root / "templates/basic/capillary.json"
        original_app = app.read_bytes()
        previous = "1.2.3"
        for name, field in sdk.VERSION_FIELDS.items():
            (self.root / name).write_bytes(original[name].replace(
                field.format(cli.VERSION).encode(), field.format(previous).encode()))
        for part, expected in (("patch", "1.2.4"), ("minor", "1.3.0"), ("major", "2.0.0")):
            with patch.object(sdk, "ROOT", self.root), patch.object(cli, "VERSION", previous):
                self.assertEqual(cli.main(["sdk", "bump", part]), 0)
            for name, field in sdk.VERSION_FIELDS.items():
                self.assertIn(field.format(expected).encode(), (self.root / name).read_bytes())
            self.assertEqual(original_app, app.read_bytes())
            previous = expected
        self.git("add", *sdk.VERSION_FIELDS)
        with self.assertRaisesRegex(ValueError, "Expected Capillary"):
            sdk.package(self.root, self.root / "out", "1.2.3")
        sdk.package(self.root, self.root / "out", previous)

    def test_sdk_bump_preflights_all_files(self):
        version_file = self.root / "VERSION"
        before = version_file.read_bytes()
        (self.root / "studio/capillary.json").write_text("{}")
        with patch.object(sdk, "ROOT", self.root), self.assertRaisesRegex(ValueError, "No files changed"):
            sdk.bump_sdk(argparse.Namespace(part="patch"))
        self.assertEqual(version_file.read_bytes(), before)

    def test_successive_cli_bumps_read_the_current_version(self):
        shutil.copytree(ROOT / "tools", self.root / "tools", dirs_exist_ok=True,
                        ignore=shutil.ignore_patterns("__pycache__"))
        launcher = [sys.executable, self.root / "capillary"]
        current = cli.VERSION
        for part in ("patch", "minor", "major"):
            subprocess.run([*launcher, "sdk", "bump", part], check=True)
            current = cli.distribution.next_version(current, part)
            self.assertEqual(subprocess.check_output([*launcher, "--version"], text=True).strip(),
                             "Capillary " + current)

    def test_reproducible_staged_content_launcher_and_checksums(self):
        archive = self.package()
        original = archive.read_bytes()
        (self.root / "tools/untracked.py").write_bytes(b"private")
        (self.root / "netkit/main.go").write_bytes(b"unstaged")
        self.assertEqual(original, self.package().read_bytes())
        with zipfile.ZipFile(archive) as package:
            prefix = archive.stem + "/"
            self.assertEqual(set(package.namelist()), {prefix + name for name in sdk.REQUIRED.union(self.includes)})
            self.assertEqual(package.read(prefix + "netkit/main.go"), b"staged")
            self.assertIn(b"\r\n", package.read(prefix + "capillary.cmd"))
            self.assertTrue(package.getinfo(prefix + "capillary").external_attr >> 16 & 0o100)
        self.assertEqual(cli.main(["sdk", "verify", str(archive)]), 0)
        args = argparse.Namespace(archive=archive, sha256=sdk.digest(archive).upper())
        sdk.check(args)
        archive.write_bytes(original + b"changed")
        with self.assertRaisesRegex(ValueError, "SHA-256 mismatch"):
            sdk.check(args)
        args.sha256 = None
        with self.assertRaisesRegex(ValueError, "SHA-256 mismatch"):
            sdk.check(args)

    def test_rejects_unsafe_archive_even_with_its_correct_digest(self):
        archive = self.package()
        with zipfile.ZipFile(archive, "a") as package:
            package.writestr(archive.stem + "/tools/../../escape.py", "unsafe")
        with self.assertRaisesRegex(ValueError, "Unexpected SDK archive entry"):
            sdk.check(argparse.Namespace(archive=archive, sha256=sdk.digest(archive)))

    def test_rejects_missing_sources_and_staged_symlink(self):
        self.git("rm", "--cached", "-q", "site/docs.css")
        with self.assertRaisesRegex(ValueError, "Missing SDK sources"):
            self.package()
        if os.name != "nt":
            (self.root / "tools/link.py").symlink_to("cli.py")
            self.git("add", "tools/link.py")
            with self.assertRaisesRegex(ValueError, "regular SDK source"):
                self.package()


if __name__ == "__main__":
    unittest.main()
