"""Text and self-contained printable reports. Never include project or remote scripts."""
from base64 import b64encode
from hashlib import sha256
from html import escape


def _summary(data):
    if data["kind"] == "warden":
        changes = data["changes"]
        return "Warden", [
            f"{len(data['findings'])} findings",
            f"Threshold {data['failOn']}",
            "Window grants inspected" if data["coverage"]["windows"] else "Window grants not inspected",
            f"{len(changes['added'])} new · {len(changes['resolved'])} resolved" if data.get("compared") else "No baseline",
        ]
    coverage = data["coverage"]
    return "OWASP Advisor", [
        f"{coverage['verified']} of {coverage['total']} verified",
        *(f"{sum(row['status'] == state for row in data['checks'])} {state}"
          for state in ("unknown", "expired", "failed")),
    ]


def _entries(data):
    if data["kind"] == "warden":
        added = set(data["changes"]["added"])
        for row in data["findings"]:
            labels = [row["path"]]
            if row["fingerprint"] in added:
                labels.append("New since baseline")
            yield row, row["severity"], row["detail"], row["fix"], labels
    else:
        for row in data["checks"]:
            labels = [row["area"], row["top10"], *row["asvs"]]
            if row["owner"]:
                labels.extend([row["owner"], row["evidence"], "Expires " + row["expires"]])
            labels.extend(item["id"] for item in row["warden"])
            yield row, row["status"], "", row["guidance"], labels


def _inventory(data):
    if data["kind"] == "advisor":
        for ref in data.get("unlinkedWarden", []):
            yield "Unlinked Warden finding " + ref["id"] + " · " + ref["severity"]
        return
    yield "Enabled services · " + (", ".join(data["services"]) or "none")
    for window in data["windows"]:
        yield "Window " + window["id"] + " · permissions " + (", ".join(window["permissions"]) or "none") + \
            " · commands " + (", ".join(window["commands"]) or "none")
    for plugin in data["plugins"]:
        yield plugin["name"] + "@" + plugin["version"] + (" · verified" if plugin["verified"] else " · unverified") + \
            " · requests " + (", ".join(plugin["permissions"]) or "none")


def _decision(data):
    if not data["passed"]:
        return "Policy failed"
    if data["kind"] == "advisor" and any(row["status"] == "unknown" for row in data["checks"]):
        return "Review incomplete"
    return "Policy passed"


def console(data):
    title, summary = _summary(data)
    lines = [f"{title} · {data['appId']} {data['version']} · {data['profile']} · {_decision(data)}",
             " · ".join(summary)]
    for row, state, detail, fix, labels in _entries(data):
        lines.extend(["", f"[{state}] {row['id']} · {row['title']}", " · ".join(labels)])
        if detail:
            lines.append(detail)
        lines.append(fix)
    lines.extend(["", *_inventory(data)])
    return "\n".join(lines).rstrip() + "\n"


_STYLE = """
*{box-sizing:border-box}body{margin:0 auto;padding:3rem 1.2rem;max-width:56rem;background:#fafafa;
color:#19191c;font:16px/1.5 system-ui,sans-serif;overflow-wrap:anywhere}
header{border-top:5px solid #d02039}h1{font-size:2.2rem;margin:.5em 0 .25em}
h2{font-size:1.1rem;margin:.3em 0}p{margin:.4rem 0}article{background:white;border:1px solid #ddd;
padding:1rem;border-radius:.5rem;margin:1rem 0}small,code{color:#505062}b{color:#ab1027}
input,select{font:inherit;margin:.3rem 0;max-width:100%;padding:.4rem .7rem}
label{margin-right:.6rem}footer{border-top:1px solid #ccc;padding-top:1rem}
@media print{form{display:none}article{break-inside:avoid}article[hidden]{display:block}}
"""
_SCRIPT = """
const form = document.querySelector('form');
form.addEventListener('input', () => {
  const text = form.elements.search.value.toLowerCase();
  const state = form.elements.state.value;
  let visible = 0;
  for (const card of document.querySelectorAll('article')) {
    card.hidden = (state && state !== card.dataset.state) || !card.textContent.toLowerCase().includes(text);
    if (!card.hidden) visible++;
  }
  document.querySelector('output').textContent = visible + ' shown';
});
"""


def html(data):
    name, summary = _summary(data)
    title = escape(f"{name} · {data['appId']} {data['version']} · {data['profile']}")
    cards, states = [], set()
    for row, state, detail, fix, labels in _entries(data):
        states.add(state)
        cards.append(f'<article data-state="{escape(state)}"><strong>{escape(state.upper())}</strong>'
                     f' · <code>{escape(row["id"])}</code><h2>{escape(row["title"])}</h2>'
                     f'<small>{escape(" · ".join(labels))}</small><p>{escape(detail)}</p>'
                     f'<p>{escape(fix)}</p></article>')
    options = "".join(f'<option>{escape(item)}</option>' for item in sorted(states))
    inventory = "".join(f'<p>{escape(line)}</p>' for line in _inventory(data))
    decision = escape(_decision(data))
    if not data["passed"]:
        decision = "<b>" + decision + "</b>"
    digest = b64encode(sha256(_SCRIPT.encode()).digest()).decode()
    return f"""<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-{digest}'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{title}</title><style>{_STYLE}</style></head>
<body><header><p>{title}</p><h1>{decision}</h1><p>{escape(' · '.join(summary))}</p></header>
<main><form role="search"><label>Filter <input type="search" name="search"></label>
<label>Status <select name="state"><option value="">All</option>{options}</select></label>
<output>{len(cards)} shown</output></form>
{''.join(cards)}{inventory}</main>
<footer>Local policy review only. Verify the reported scope before release. Print includes every result.</footer>
<script>{_SCRIPT}</script></body></html>
"""
