"""Run the native Blood benchmark in an isolated workspace. Results are in microseconds."""

import json
from pathlib import Path
import shutil
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]


def benchmark():
    with tempfile.TemporaryDirectory(prefix="capillary-search-") as folder:
        work = Path(folder)
        shutil.copytree(ROOT / "engine/search", work / "search")
        shutil.copytree(ROOT / "tests/search", work / "bench")
        (work / "workspace.blood").write_text(
            'Workspace { toolchain: "0.0.26", members: ["search", "bench"] }\n'
        )
        output = subprocess.check_output(
            ["blood", "run", "--release", "searchbench.main"], cwd=work, text=True
        )
    report = json.loads(output)
    if report["documents"] != 1_000_000 or len(report["samples"]) != 4:
        raise RuntimeError("Unexpected search benchmark size")
    return report


if __name__ == "__main__":
    print(json.dumps(benchmark(), indent=2))
