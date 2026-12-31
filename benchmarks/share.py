"""Render the two macOS release comparisons as portable PDF, PNG, CSV and JSON."""
import argparse
import csv
from datetime import date
import json
from pathlib import Path
import statistics
import subprocess
import zipfile

from reportlab.lib.colors import HexColor
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen.canvas import Canvas

HERE = Path(__file__).resolve().parent
APPS = ("capillary", "electron", "tauri")
NAMES = ("Capillary", "Electron", "Tauri")
COLORS = ("#087360", "#486aba", "#bb581e")
INK, SUB, HAIR, PAPER = "#112f2b", "#50635f", "#dce4df", "#fafbf8"
METRICS = [
    ("readyMs", "First reply", "From launch", "ms", 1, 0),
    ("totalBytes", "Memory", "Host + helpers", "MiB", 2**20, 1),
    ("queryUs", "Filtered sum", "First pass", "µs", 1, 1),
    ("maskedUs", "Masked sum", "All apps masked", "µs", 1, 1),
    ("roundTripUs", "Serial IPC", "1,000 reads", "µs", 1, 1),
    ("sustainedUs", "Later IPC", "3,000 reads", "µs", 1, 1),
    ("warmBuildMs", "Warm build", "Unchanged app", "ms", 1, 1),
]
W, H = 1000, 1250
COLS = (295, 520, 745)


def measure(result, key):
    values = result[key] if key == "warmBuildMs" else [s[key] for s in result["samples"]]
    summary = dict(min=min(values), median=statistics.median(values), max=max(values))
    if result["summary"][key] != summary:
        raise ValueError(f"Summary disagrees with the samples for {key}")
    return summary


def load(path, workload):
    data = json.loads(path.read_text())
    if data.get("workload") != workload or set(data["results"]) != set(APPS):
        raise ValueError(f"Expected a complete three-app {workload} comparison")
    results = list(data["results"].values())
    for key in ("warmBuildMs", "samples"):
        if not results[0][key] or len({len(r[key]) for r in results}) != 1:
            raise ValueError(f"Unbalanced {key}")
    for result in results:
        if result["installedBytes"] != result["summary"]["installedBytes"]:
            raise ValueError("Inconsistent bundle size")
        for sample in result["samples"]:
            if sample["totalBytes"] != sample["hostBytes"] + sum(size for _, size in sample["helpers"]):
                raise ValueError("Inconsistent combined memory")
    return data


def metrics(data):
    for metric in METRICS:
        if metric[0] not in ("queryUs", "maskedUs") or data["workload"] == "ledger":
            yield metric


def write_csv(path, runs):
    with path.open("w", newline="") as f:
        writer = csv.writer(f)
        writer.writerow(["workload", "framework", "metric", "unit", "samples", "median", "min", "max"])
        for data in runs:
            for app in APPS:
                result = data["results"][app]
                prefix = [data["workload"], app]
                writer.writerow(prefix + ["installedBytes", "bytes", 1] + [result["installedBytes"]] * 3)
                for key, _, _, unit, scale, _ in [*metrics(data), ("hostBytes", "", "", "MiB", 2**20, 1)]:
                    row = measure(result, key)
                    count = len(result["warmBuildMs" if key == "warmBuildMs" else "samples"])
                    writer.writerow(prefix + [key, unit, count] + [row[k] / scale for k in ("median", "min", "max")])


def setup_fonts():
    for name, file, index in [("body", "HelveticaNeue", 0), ("bold", "HelveticaNeue", 1),
                              ("title", "Avenir Next", 0), ("mono", "Menlo", 0)]:
        pdfmetrics.registerFont(TTFont(name, f"/System/Library/Fonts/{file}.ttc", subfontIndex=index))


def caption(data):
    results = data["results"]
    sizes = [results[app]["installedBytes"] for app in APPS]

    def leader(key):
        times = [measure(results[app], key)["median"] for app in APPS]
        return " and ".join(name for name, t in zip(NAMES, times) if t == min(times))

    return (f"One million transactions on {data['cpu']}. Same UI.\n\n"
            f"{data['versions']['capillary']}   {sizes[0]/1000:.1f} kB\n"
            f"Electron   {sizes[1]/1e6:.2f} MB\nTauri   {sizes[2]/1e6:.2f} MB\n\n"
            f"{leader('readyMs')} led first reply. "
            f"{leader('maskedUs')} led the masked sum (parallel Blood, serial JS/Rust). {leader('roundTripUs')} led initial serial reads.\n\n"
            f"{len(results['capillary']['samples'])} launches per app on macOS {data['macOS']}.\n")


def text(c, x, y, value, size=22, font="body", color=INK, right=False):
    width = pdfmetrics.stringWidth(value, font, size)
    if (x - width if right else W - x - width) < 25:
        raise ValueError(f"Text exceeds page width: {value}")
    c.setFont(font, size)
    c.setFillColor(HexColor(color))
    (c.drawRightString if right else c.drawString)(x, H-y, value)


def rect(c, x, y, width, height, color):
    c.setFillColor(HexColor(color))
    c.rect(x, H-y-height, width, height, fill=1, stroke=0)


def heading(c, data, number, title, subtitle):
    rect(c, 0, 0, W, H, PAPER)
    c.setLineCap(1)
    c.setLineWidth(5)
    for r, color in [(18, COLORS[0]), (10, "#53ae90")]:
        c.setStrokeColor(HexColor(color))
        c.arc(74-r, H-63-r, 74+r, H-63+r, 48, 264)
    c.setStrokeColor(HexColor("#ee743d"))
    c.line(75, H-63, 91, H-63)
    text(c, 103, 73, data["versions"]["capillary"], 29, "title")
    text(c, 945, 69, f"DESKTOP BENCHMARKS    /    0{number}", 17, "mono", SUB, True)
    rect(c, 55, 107, 890, 2, INK)
    text(c, 53, 192, title, 60, "title")
    text(c, 55, 239, subtitle, 25, color=SUB)
    rect(c, 55, 1140, 890, 2, INK)
    stamp = date.fromisoformat(data["date"]).strftime("%d %b %Y")
    machine = f'{data["cpu"]}   /   {data["memoryBytes"] // 2**30} GiB   /   macOS {data["macOS"]}   /   arm64'
    text(c, 55, 1195, machine, 18, "mono", SUB)
    text(c, 945, 1195, stamp, 18, "mono", SUB, True)


def draw_page(c, data, number):
    ledger = data["workload"] == "ledger"
    title = "One million transactions" if ledger else "A desktop counter"
    subtitle = ("Each query scans every row to total one category over a date range." if ledger else
                "A shared web interface reads and increments a value in the host app.")
    heading(c, data, number, title, subtitle)
    results = [data["results"][app] for app in APPS]
    versions = data["versions"]
    labels = [versions["capillary"].split()[-1] + " / Blood", versions["electron"] + " / JS", versions["tauri"] + " / Rust"]
    for x, name, label, color in zip(COLS, NAMES, labels, COLORS):
        text(c, x, 320, name, 30, "title", color)
        text(c, x, 350, label, 18, "mono", SUB)
    text(c, 55, 319, "LOWER IS", 17, "mono", SUB)
    text(c, 55, 344, "BETTER", 17, "mono", SUB)
    rect(c, 35, 379, 930, 108, INK)
    text(c, 55, 427, "App bundle", 25, "bold", PAPER)
    text(c, 55, 458, "Installed size", 20, color="#b6ccc5")
    for x, r in zip(COLS, results):
        size = r["installedBytes"]
        value = f"{size/1000:.1f} kB" if size < 1_000_000 else f"{size/1e6:.2f} MB"
        text(c, x, 447, value, 32, "bold", PAPER)
    rows = list(metrics(data))
    step = 520 / len(rows)
    for i, (key, label, description, unit, scale, places) in enumerate(rows):
        y = 487 + step * i
        if i:
            rect(c, 55, y, 890, 1.4, HAIR)
        mid = y + step / 2
        text(c, 55, mid-3, label, 24, "bold")
        text(c, 55, mid+25, description, 19, color=SUB)
        values = [measure(r, key)["median"] / scale for r in results]
        for x, value, color in zip(COLS, values, COLORS):
            text(c, x, mid-3, f"{value:,.{places}f} {unit}", 26, "bold")
            rect(c, x, mid+14, 182, 10, HAIR)
            rect(c, x, mid+14, 182 * value / max(values), 10, color)
    rect(c, 55, 1007, 890, 1.4, HAIR)
    n, b = len(results[0]["samples"]), len(results[0]["warmBuildMs"])
    text(c, 55, 1050, f"Medians of {n} launches and {b} warm builds per app. Bundle size measured once.", 21, "bold")
    note = ("Blood uses parallel masks. JS and Rust run serially and mask in pass two." if ledger else
            "The later reads check the updated counter after one increment in each app.")
    text(c, 55, 1083, note, 21, color=SUB)
    text(c, 55, 1115, "Memory is a snapshot. Each row uses its own scale starting at zero.", 21, color=SUB)
    c.showPage()


def methodology(c, runs):
    heading(c, runs[0], 3, "How the apps were tested",
            "Minimum and maximum values across measured runs on one Mac.")
    y = 285
    for data, name in zip(runs, ("LEDGER", "COUNTER")):
        text(c, 55, y+21, name, 18, "mono", SUB)
        for x, app, color in zip(COLS, NAMES, COLORS):
            text(c, x, y+21, app, 23, "bold", color)
        y += 36
        for key, label, _, unit, scale, places in metrics(data):
            rect(c, 55, y, 890, 1, HAIR)
            text(c, 55, y+27, f"{label} ({unit})", 20)
            for x, app in zip(COLS, APPS):
                row = measure(data["results"][app], key)
                bounds = [f"{row[k]/scale:.{places}f}" for k in ("min", "max")]
                text(c, x, y+27, " - ".join(bounds), 18, "mono")
            y += 35
        y += 24
    y += 6
    blood = runs[0]["versions"]["blood"].split()[1]
    notes = [
        f"Blood {blood} uses the performance profile for Ledger and compact for Counter.",
        "Capillary and Tauri use system WebKit. Electron bundles Chromium and Node.js.",
        "Launch order rotates after one warmup. First reply includes open -g, setup and load.",
        "The same page checks 1,000 serial reads after 50 warmups, then 3,000 later reads.",
        "Capillary reads a typed Blood field. All apps make a host call for every serial read.",
        "Ledger checks 96 queries per pass, including IPC. Blood runs up to four workers",
        "per scan. JS and Rust scan serially, switching from branches to masks in pass two.",
        "Memory sums host and helper footprints one second after the last reply. GPU usage",
        "varies. Sizes count regular files. Warm builds reuse each tool’s own caches.",
    ]
    for line in notes:
        text(c, 55, y+20, line, 20, color=SUB)
        y += 29
    c.showPage()


def export(paths, output):
    runs = [load(p, key) for p, key in zip(paths, ("ledger", "counter-background"))]
    for key in ("versions", "cpu", "macOS", "build", "memoryBytes"):
        if runs[0][key] != runs[1][key]:
            raise ValueError(f"Different {key} across runs")
    output.mkdir(parents=True, exist_ok=True)
    report = output / "Capillary-benchmarks.pdf"
    setup_fonts()
    c = Canvas(str(report), pagesize=(W, H), invariant=True)
    c.setTitle("Capillary, Electron and Tauri | Desktop benchmarks")
    c.setAuthor("Capillary")
    for number, data in enumerate(runs, 1):
        draw_page(c, data, number)
    methodology(c, runs)
    c.save()
    summary = output / "results.csv"
    write_csv(summary, runs)
    post = output / "caption.txt"
    post.write_text(caption(runs[0]), encoding="utf-8")
    files = [report, summary, post]
    for i, name in enumerate(("ledger", "counter"), 1):
        prefix = output / f"Capillary-{name}"
        subprocess.run(["pdftoppm", "-f", str(i), "-l", str(i), "-singlefile",
                        "-r", "144", "-png", report, prefix], check=True)
        raw = output / f"{name}.json"
        raw.write_text(json.dumps(runs[i-1], indent=2) + "\n")
        files.extend([prefix.with_suffix(".png"), raw])
    archive = output / "Capillary-benchmarks.zip"
    with zipfile.ZipFile(archive, "w", zipfile.ZIP_DEFLATED) as bundle:
        for path in files:
            bundle.write(path, path.name)
    print(archive)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("ledger", "counter"):
        parser.add_argument("--" + name, type=Path,
                            default=HERE / f"results/macos-arm64-{name}-5-release.json")
    parser.add_argument("--output", type=Path, default=HERE.parent / "build/benchmarks-share")
    args = parser.parse_args()
    export([args.ledger, args.counter], args.output)
