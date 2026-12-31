"""Omit the JSON patch encoder in builds with no renderer state grants."""


def compact(work):
    path = work / "core/state.blood"
    source = path.read_text(encoding="utf-8")
    flag = "priv const STATE_PATCHES: bool = true"
    if source.count(flag) != 1:
        raise ValueError("Incompatible state template.")
    path.write_text(source.replace(flag, "priv const STATE_PATCHES: bool = false"), encoding="utf-8")
