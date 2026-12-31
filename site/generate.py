"""Build a standalone offline reference and individually addressable HTML guides."""
import base64
import hashlib
from html import escape, unescape
import json
from pathlib import Path
import re
import shutil
from string import Template
import sys
import tempfile
from urllib.parse import quote, unquote, urlsplit

SITE = Path(__file__).resolve().parent
ROOT = SITE.parent
REPO = "https://github.com/dgtlss/capillary-sdk"
SECURITY_PLUGINS = ("redact", "audit-log", "permissions", "privacy", "sbom", "secure-clipboard",
                    "vault", "biometrics", "app-lock", "oauth", "passkeys")
GROUPS = {
    "Get started": "index installation sdk releases cli studio ecosystem registry migrate electron",
    "Security": "security warden advisor security-centre user-presence security-auth example-security-auth",
    "Security plugins": " ".join("plugin-" + name for name in SECURITY_PLUGINS),
    "Plugin SDK": "plugin-manager plugin-authoring plugin-build plugin-registry plugin-review",
    "Example apps": "example-editor example-database example-native example-torrent example-ink example-ledger example-pace example-pulse example-plain example-buffers example-compute example-dataset example-search example-scene example-trace example-servicekit example-jobs",
    "Data and compute": "buffers compute tasks dataset grid search scene trace servicekit jobs",
    "Build an app": "blood renderer state hybrid ui ui-components ui-data frontends hot live-blood plugins database network desktop-background",
    "Platforms": "plain windows hybrid-mac hybrid-windows hybrid-linux desktop-mac desktop-windows services-mac services-windows",
    "Test and debug": "developer-tools diagnostics startup performance performance-comparison ledger-benchmark",
    "Distribution": "installers signing updates publishing multibuild deploy cloud server",
    "Reference": "architecture",
    "Development archive": "comparison-5 comparison-4-1 comparison-4 comparison roadmap-5 roadmap-4-1 roadmap-4 roadmap-3 roadmap-2 roadmap",
}
LABELS = {
    "plugin-review": "Publisher and security checks", "ui-data": "Data grid and code editor",
    "deploy": "Capillary Deploy", "tasks": "Background tasks",
    "plugin-manager": "Find and install", "plugin-authoring": "Create a plugin",
    "plugin-build": "Build and permissions", "plugin-registry": "Publish and review",
    "installation": "Quick installation", "registry": "Plugins and templates",
    "example-editor": "Contour · Code editor", "example-database": "Quarry · Database client",
    "example-native": "Takebook · Native controls", "performance-comparison": "Compare desktop frameworks",
    "example-torrent": "Torrent · Data explorer", "roadmap-5": "Milestone 5.0", "grid": "Virtual data grid",
    "releases": "Release notes", "ledger-benchmark": "Desktop benchmarks",
    "index": "Overview", "sdk": "Install the SDK", "cli": "Projects and CLI", "studio": "Capillary Studio",
    "ecosystem": "Templates and packages", "electron": "Port an Electron app", "migrate": "Migration assistant",
    "desktop-background": "Background work", "cloud": "Deploy Capillary Cloud", "server": "Cloud server API",
    "example-pulse": "Pulse · Live topics",
    "example-ink": "Ink · Palette editor", "example-ledger": "Ledger · Cashbook", "example-pace": "Pace · Speech timer",
    "blood": "Blood API", "hybrid": "Native controls", "frontends": "Front-end builds", "hot": "Hot updates",
    "hybrid-mac": "Controls on macOS", "hybrid-windows": "Controls on Windows", "hybrid-linux": "Controls on Linux",
    "desktop-mac": "macOS integrations", "desktop-windows": "Windows integrations",
    "services-mac": "macOS services", "services-windows": "Windows services",
    "comparison-5": "Benchmark run 5.0", "comparison-4-1": "Benchmark run 4.1", "comparison-4": "Benchmark run 4.0",
    "performance": "Performance", "multibuild": "Cross-platform releases", "architecture": "Host contract",
    "roadmap-4-1": "Milestone 4.1", "roadmap-4": "Milestone 4.0", "roadmap": "Milestone 1.0", "roadmap-2": "Milestone 2.0", "roadmap-3": "Milestone 3.0",
}
INLINE = re.compile(r"`([^`]+)`|(!?)\[([^\]]+)\]\(([^\s)]+)\)|\*\*(.+?)\*\*|(?<!\w)\*([^*]+)\*(?!\w)")
HEADING = re.compile(r"^(#{1,6}) (.+)")
LIST = re.compile(r"^(-|\d+\.) (.+)")


def pages():
    sources = [("index", ROOT / "README.md")]
    sources.extend((p.stem, p) for p in sorted((ROOT / "docs").glob("*.md")))
    sources.extend(("example-" + p.parent.name, p) for p in sorted((ROOT / "examples").glob("*/README.md")))
    sources.extend(("plugin-" + name, ROOT / "registry/community/capillary" / name / "1.0.0/README.md")
                   for name in SECURITY_PLUGINS)
    paths = dict(sources)
    if len({key.lower() for key, _ in sources}) != len(sources):
        raise ValueError("Duplicate page name")
    for key, path in paths.items():
        if not re.fullmatch(r"[a-zA-Z0-9_-]+", key) or path.resolve() != path:
            raise ValueError(f"Unsafe page name or link: {path}")
    return paths


def slug(title):
    return re.sub(r"[^\w -]", "", title.lower()).replace(" ", "-") or "section"


class Markdown:
    """The repository's Markdown subset. No raw HTML, arbitrary URL schemes or remote embeds."""
    def __init__(self, path, links, output):
        self.path = path
        self.links = links
        self.output = output
        self.sections = []

    def target(self, url, image=False):
        try:
            parsed = urlsplit(url)
            if parsed.scheme or parsed.netloc:
                if (not image and parsed.scheme == "https" and parsed.hostname and not parsed.username
                        and "\\" not in url and all(char.isprintable() for char in url)):
                    return url
                return None
            path = self.path.parent / unquote(parsed.path) if parsed.path else self.path
            local = path.resolve()
            relative = local.relative_to(ROOT).as_posix()
        except (ValueError, RuntimeError, OSError):
            return None
        if image:
            if (local.suffix.lower() != ".png" or not local.is_file()
                    or not relative.startswith(("docs/images/", "studio/artifacts/", "examples/"))):
                return None
            dest = self.output / relative
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(local, dest)
            return quote(relative)
        fragment = "#" + quote(unquote(parsed.fragment)) if parsed.fragment else ""
        page = local / "README.md" if local.is_dir() else local
        if page in self.links:
            return self.links[page] + fragment
        if local.is_file() or local.is_dir():
            kind = "tree" if local.is_dir() else "blob"
            return f"{REPO}/{kind}/main/{quote(relative)}{fragment}"
        return None

    def picture(self, url, alt, width=""):
        target = self.target(url, image=True)
        if not target:
            return escape(alt)
        size = f' width="{width}"' if re.fullmatch(r"[0-9]{1,4}", width) else ""
        return f'<img src="{escape(target)}" alt="{escape(alt)}"{size} loading="lazy">'

    def inline(self, line):
        result = []
        pos = 0
        for match in INLINE.finditer(line):
            result.append(escape(line[pos:match.start()]))
            code, image, label, url, bold, italic = match.groups()
            if code:
                result.append(f"<code>{escape(code)}</code>")
            elif bold:
                result.append(f"<strong>{escape(bold)}</strong>")
            elif italic:
                result.append(f"<em>{escape(italic)}</em>")
            elif image:
                result.append(self.picture(url, label))
            else:
                href = self.target(url)
                label = escape(label)
                result.append(f'<a href="{escape(href)}">{label}</a>' if href else label)
            pos = match.end()
        return "".join(result) + escape(line[pos:])

    def render(self, source):
        lines = source.splitlines()
        result = []
        used = {"menu", "guides", "search", "results", "close", "content"}
        i = 0
        while i < len(lines):
            line = lines[i]
            i += 1
            heading = HEADING.match(line)
            entry = LIST.match(line)
            if not line.strip():
                continue
            if line.startswith("```"):
                label = escape(line[3:]) or "Code"
                start = i
                while i < len(lines) and lines[i] != "```":
                    i += 1
                if i == len(lines):
                    raise ValueError(f"Unclosed code fence in {self.path}")
                code = escape("\n".join(lines[start:i]))
                i += 1
                result.append(f'<div class="snippet"><div>{label}<button type="button">Copy</button></div>'
                              f'<pre tabindex="0"><code>{code}</code></pre></div>')
            elif heading:
                level = len(heading[1])
                title = heading[2]
                anchor = base = slug(title)
                n = 0
                while anchor in used:
                    n += 1
                    anchor = f"{base}-{n}"
                used.add(anchor)
                self.sections.append((level, title, anchor, len(result)))
                result.append(f'<h{level} id="{anchor}">{self.inline(title)}</h{level}>')
            elif line.startswith("|") and i < len(lines) and re.fullmatch(r"\|[\s:|-]+\|", lines[i]):
                def row(text, cell):
                    cells = "".join(f"<{cell}>{self.inline(x.strip())}</{cell}>" for x in text[1:-1].split("|"))
                    return f"<tr>{cells}</tr>"
                result.append('<div class="table" tabindex="0"><table><thead>' + row(line, "th") + "</thead><tbody>")
                i += 1
                while i < len(lines) and lines[i].startswith("|"):
                    result.append(row(lines[i], "td"))
                    i += 1
                result.append("</tbody></table></div>")
            elif entry:
                kind = "ul" if entry[1] == "-" else "ol"
                attr = "" if kind == "ul" else f' start="{entry[1][:-1]}"'
                result.append(f"<{kind}{attr}>")
                i -= 1
                while i < len(lines) and (entry := LIST.match(lines[i])) and (entry[1] == "-") == (kind == "ul"):
                    result.append(f"<li>{self.inline(entry[2])}</li>")
                    i += 1
                result.append(f"</{kind}>")
            elif line.startswith("<img "):
                attrs = dict(re.findall(r' (src|alt|width)="([^"]*)"', line))
                result.append(self.picture(attrs.get("src", ""), attrs.get("alt", ""), attrs.get("width", "")))
            else:
                while (i < len(lines) and lines[i].strip() and not LIST.match(lines[i])
                       and not lines[i].startswith(("#", "```", "|", "<img "))):
                    line += " " + lines[i].strip()
                    i += 1
                result.append(f"<p>{self.inline(line)}</p>")
        return result


def data_uri(mime, data):
    return f"data:{mime};base64," + base64.b64encode(data).decode("ascii")


def digest(text):
    return "sha256-" + base64.b64encode(hashlib.sha256(text.encode("utf-8")).digest()).decode("ascii")


def embedded_image(match):
    path = ROOT / unquote(match[1])
    data = path.read_bytes()
    # Prebuilt thumbnails keep the portable book small without adding an
    # image codec dependency. A changed original always wins over a stale thumbnail.
    key = hashlib.sha256(data).hexdigest()[:16]
    thumb = SITE / "previews" / f"{path.stem.lower()}-{key}.webp"
    uri = data_uri("image/webp", thumb.read_bytes()) if thumb.is_file() else data_uri("image/png", data)
    return f'<img src="{uri}"'


def book_link(key, anchor=""):
    # Existing links to headings on the overview keep their original fragments.
    if anchor:
        return "#" + ("" if key == "index" else key + ":") + anchor
    return "#guide-" + key


def book_markup(markup):
    # Only transform tags generated by Markdown. Code samples are already escaped.
    markup = re.sub(r'href="([a-zA-Z0-9_-]+)\.html(?:#([^"]+))?"',
                    lambda m: f'href="{book_link(m[1], m[2])}"', markup)
    return re.sub(r'<img src="([^"]+)"', embedded_image, markup)


def build(output, version):
    paths = pages()
    links = {path: f"{key}.html" for key, path in paths.items()}
    content = {key: path.read_text(encoding="utf-8") for key, path in paths.items()}
    # Render the same self-contained examples as the interactive gallery, without a web server.
    if "ui-components" in content:
        examples = [item for path in (ROOT / "ui/examples").glob("*.json")
                    for item in json.loads(path.read_text(encoding="utf-8"))]
        for item in sorted(examples, key=lambda entry: entry["name"]):
            name = item["id"]
            factory = "Capillary" + "".join(part.capitalize() for part in name.split("-"))
            ready = f'\n({item["ready"]})(control);' if item.get("ready") else ""
            content["ui-components"] += (
                f'\n## {item["name"]}\n\n{item["details"]}\n\n'
                f'`capillary ui add {name}` · [TypeScript API](../ui/{name}.d.ts)\n\n'
                f'```js\nconst control = {factory}(host, {item["options"]});{ready}\n```\n')
    # Keep the overview release heading in sync with the launcher in the SDK.
    content["index"] = re.sub(r"\A# Capillary [\d.]+(?=\n)", f"# Capillary {version.rsplit('.', 1)[0]}", content["index"])
    labels = {key: LABELS.get(key, source.partition("\n")[0].removeprefix("# ")) for key, source in content.items()}
    groups = {key: group for group, keys in GROUPS.items() for key in keys.split() if key in paths}
    groups.update({key: "More guides" for key in paths if key not in groups})
    template = Template((SITE / "page.html").read_text(encoding="utf-8"))
    style = (SITE / "docs.css").read_text(encoding="utf-8")
    script = (SITE / "docs.js").read_text(encoding="utf-8")
    mark = data_uri("image/svg+xml", (SITE / "mark.svg").read_bytes())
    search = []
    guides, outlines, titles = {}, {}, {}
    keys = list(groups)
    for key, group in groups.items():
        path = paths[key]
        renderer = Markdown(path, links, output)
        blocks = renderer.render(content[key])
        if not renderer.sections or renderer.sections[0][0] != 1:
            raise ValueError(f"Missing title in {path}")
        title = titles[key] = renderer.sections[0][1]
        toc = []
        for i, (level, heading, anchor, start) in enumerate(renderer.sections):
            end = renderer.sections[i + 1][3] if i + 1 < len(renderer.sections) else len(blocks)
            plain = unescape(re.sub("<[^>]+>", " ", " ".join(blocks[start + 1:end])))
            search.append([links[path] + ("#" + anchor if i else ""), title, heading, labels[key], " ".join(plain.split())])
            if level in (2, 3):
                toc.append(f'<a class="level-{level}" href="{key}.html#{anchor}">{escape(heading)}</a>')
        neighbours = []
        for offset, text in ((-1, "← Previous"), (1, "Next →")):
            index = keys.index(key) + offset
            if 0 <= index < len(keys):
                other = keys[index]
                direction = "next" if offset > 0 else "prev"
                neighbours.append(f'<a rel="{direction}" href="{other}.html"><small>{text}</small>{escape(labels[other])}</a>')
        source = f"{REPO}/blob/main/{quote(path.relative_to(ROOT).as_posix())}"
        body = "\n".join(blocks)
        guides[key] = (f'<section id="guide-{key}" class="guide" data-label="{escape(labels[key])}">'
                       f'<div class="breadcrumb">{group} <span>/</span> {escape(labels[key])}</div>'
                       f'<article>{body}</article>'
                       f'<nav class="pager" aria-label="Adjacent guides">{"".join(neighbours)}</nav></section>')
        outlines[key] = (f'<div data-guide="guide-{key}"><nav aria-label="On this page">{"".join(toc)}</nav>'
                         f'<a href="{source}">View source ↗</a></div>')

    for key in keys:
        book = key == "index"
        navigation = []
        previous = None
        for other, section in groups.items():
            if previous != section:
                navigation.append(f'<h2>{section}</h2>')
                previous = section
            current = ' aria-current="page"' if key == other else ""
            href = book_link(other) if book else other + ".html"
            navigation.append(f'<a href="{href}"{current}>{escape(labels[other])}</a>')
        if book:
            chapters = []
            for other, guide in guides.items():
                if other != "index":
                    guide = re.sub(r'(<h[1-6] id=")', lambda m: m[1] + other + ":", guide)
                chapters.append(guide)
            body = book_markup("".join(chapters))
            sidebar = book_markup("".join(outlines.values()))
        else:
            body = guides[key]
            sidebar = outlines[key].replace(f'href="{key}.html#', 'href="#')
        html = template.substitute(
            title=escape(titles[key]), version=escape(version), mark=mark, style=style, style_hash=digest(style),
            images="data:" if book else "data: 'self'",
            script=script, scripts=f"'{digest(script)}'" + ("" if book else " 'self'"),
            search_index='' if book else '<script src="search.js"></script>',
            menu="".join(navigation), guides=body, outlines=sidebar,
            home=book_link("index") if book else "index.html", install=book_link("sdk") if book else "sdk.html")
        (output / links[paths[key]]).write_text(html, encoding="utf-8")
    (output / "search.js").write_text("const pages = " + json.dumps(search).replace("<", "\\u003c") + ";\n", encoding="utf-8")
    print(f"Built a standalone reference with {len(paths)} guides and {len(search)} searchable sections.")


def main(version):
    dest = ROOT / "build/site"
    if dest.resolve() != dest:
        raise ValueError(f"Refusing to replace a linked output directory: {dest}")
    dest.parent.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=dest.parent) as tmp:
        stage = Path(tmp) / "site"
        stage.mkdir()
        build(stage, version)
        if dest.exists():
            dest.rename(Path(tmp) / "previous")
        stage.rename(dest)
    print(dest / "index.html")


if __name__ == "__main__":
    main(sys.argv[1])
