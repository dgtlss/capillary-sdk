"""Generate bounded, typed getters. A manifest may select fields, never expressions."""
import re


def validate(reads):
    if not isinstance(reads, dict) or not 1 <= len(reads) <= 64:
        raise ValueError("scalarReads must contain 1 to 64 commands.")
    for name, spec in reads.items():
        if (not isinstance(name, str) or not re.fullmatch(r"[A-Za-z][A-Za-z0-9_.-]{0,63}", name)
                or name.startswith("cap.")):
            raise ValueError("Invalid or reserved scalar read command.")
        if (not isinstance(spec, dict) or set(spec) != {"type", "field"}
                or spec["type"] not in ("i64", "u64", "bool", "length")
                or not isinstance(spec["field"], str)
                or not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]{0,63}", spec["field"])):
            raise ValueError(f"scalarReads.{name} needs a field identifier and type i64, u64, bool or length.")


def stage(work, reads):
    validate(reads)
    cases = []
    for name, spec in reads.items():
        field = "state." + spec["field"]
        kind = spec["type"]
        if kind == "length":
            field = f"scalar_length({field})"
            kind = "u64"
        cases.append(f'        "{name}" => scalar_{kind}({field})')
    code = (work / "bridge/scalars.inl").read_text(encoding="utf-8")
    path = work / "bridge/abi.blood"
    source = path.read_text(encoding="utf-8")
    stub = "    // SCALAR_READS\n    .None"
    if source.count(stub) != 1:
        raise ValueError("Incompatible scalar bridge template.")
    source = source.replace(stub, "    scalar_reply(state, req)")
    path.write_text(source + code.replace("// GETTERS", "\n".join(cases)), encoding="utf-8")
