"""Check local documentation links and build the published Blood API examples."""
import sys
from pathlib import Path
import re
import subprocess
import tempfile
from urllib.parse import unquote, urlsplit

ROOT = Path(__file__).resolve().parents[1]


def links():
    checked = 0
    pages = [ROOT / "README.md", *(ROOT / "docs").rglob("*.md"), *(ROOT / "examples").rglob("*.md")]
    for page in pages:
        if ".capillary" in page.parts:
            continue
        text = page.read_text(encoding="utf-8")
        urls = re.findall(r'\]\(([^)\s]+)\)|<img\b[^>]*\bsrc="([^"]+)"', text)
        for markdown, image in urls:
            url = urlsplit(markdown or image)
            if url.scheme or url.netloc:
                continue
            target = page.parent / unquote(url.path) if url.path else page
            if not target.exists():
                raise RuntimeError(f"Missing target in {page}: {markdown or image}")
            if url.fragment:
                if target.is_dir():
                    target = target / "README.md"
                headings = re.findall(r"^#{1,6} (.+)$", target.read_text(encoding="utf-8"), flags=re.M)
                anchors = {re.sub(r"[^\w -]", "", h.lower()).replace(" ", "-") for h in headings}
                if unquote(url.fragment) not in anchors:
                    raise RuntimeError(f"Missing heading in {target}: {url.fragment}")
            checked += 1
    print(f"Checked {checked} local documentation links and images.", flush=True)


def blood():
    guide = (ROOT / "docs/blood.md").read_text(encoding="utf-8")
    config, note, clock = re.findall(r"```blood\n(.*?)\n```", guide, flags=re.S)
    with tempfile.TemporaryDirectory(prefix="capillary-guide-") as tmp:
        project = Path(tmp) / "Notes"
        cli = [sys.executable, "-X", "utf8", ROOT / "capillary"]
        subprocess.run([*cli, "new", project, "--id", "dev.example.notes"], check=True)
        source = project / "src/main.blood"
        source.write_text("namespace app\n\n" + config + "\n\n" + note + "\n", encoding="utf-8")
        subprocess.run([*cli, "check", project], check=True)
        declarations = note.split("pub fn handle(", 1)[0]
        source.write_text("namespace app\n\n" + config.replace("note.update", "clock.read")
                          + "\n\n" + declarations + clock + "\n", encoding="utf-8")
        subprocess.run([*cli, "check", project], check=True)


if __name__ == "__main__":
    links()
    blood()
