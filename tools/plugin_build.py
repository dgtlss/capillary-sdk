"""Stage verified plugin sources and generate bindings in private build directories."""
import re
import tempfile

import signing
import typescript


def helper_name(manifest):
    # Neither component can contain an underscore. Windows adds .exe at launch.
    return manifest["name"][1:].replace("/", "_")


def commands(manifest):
    for method, signature in sorted(manifest.get("commands", {}).items()):
        name = manifest["blood"] + "." + method
        if name.startswith("cap.") or len(name) > 64:
            raise ValueError(f"Reserved or oversized plugin command: {name}")
        yield method, name, signature["input"], signature["output"]


def bridge(manifest):
    """Named ESM exports, also used by plugin author tests."""
    js, declarations = [], []
    for method, name, arg, result in commands(manifest):
        # Keep exported method names (including globalThis) out of local scope.
        js.append(f'function _{method}(value) {{ return globalThis.capillary.invoke("{name}", value); }}\n'
                  f'export {{ _{method} as {method} }};\n')
        declarations.append(f'export function {method}(value: {typescript.PRIMITIVES[arg]}): '
                            f'Promise<{typescript.PRIMITIVES[result]}>;\n')
    return {"bridge.js": "".join(js), "bridge.d.ts": "".join(declarations)} if js else {}


def installed(project, config):
    if not config.get("plugins"):
        return []
    import plugin_install
    packages = plugin_install.installed(project, config)
    modules = set(config.get("engines", []))
    for manifest, _ in packages:
        if config.get("renderer") == "native" and ("native" in manifest or "renderer" in manifest):
            raise ValueError(f"{manifest['name']} requires the web renderer.")
        if "blood" in manifest:
            module = manifest["blood"]
            if module in modules:
                raise ValueError(f"Duplicate Blood package: {module}")
            modules.add(module)
        for _, name, _, _ in commands(manifest):
            if name in config.get("scalarReads", {}):
                raise ValueError(f"Plugin command conflicts with scalarReads: {name}")
    return packages


def add_dependencies(path, modules):
    """Insert workspace dependencies in the staged package, preserving other fields."""
    if not modules:
        return
    source = path.read_text(encoding="utf-8")
    # Keep offsets stable while hiding comments and strings that resemble fields.
    masked = typescript.TOKEN.sub(lambda m: m[0] if re.fullmatch(r'"[a-z][a-z0-9_]*"', m[0])
                                  else " " * len(m[0]), source)
    deps = re.search(r'\bdeps\s*:\s*\[', masked)
    if deps:
        offset = deps.end()
        end = masked.find("]", offset)
        if end < 0:
            raise ValueError(f"Unclosed deps list in {path}")
        body = masked[offset:end]
        existing = set(re.findall(r'\bDep\s*\{[^{}]*?\bname\s*:\s*"([a-z][a-z0-9_]*)"', body))
        modules = [module for module in modules if module not in existing]
        if not modules:
            return
        prefix, suffix = "", ", " if body.strip() else ""
    else:
        package = re.search(r'\bPackage\s*\{', masked)
        if not package:
            raise ValueError(f"Missing Package declaration in {path}")
        offset = package.end()
        prefix, suffix = " deps: [", "], "
    entries = ", ".join(f'Dep {{ name: "{module}" }}' for module in modules)
    path.write_text(source[:offset] + prefix + entries + suffix + source[offset:], encoding="utf-8")


def stage_blood(work, packages, copy_tree):
    members = []
    modules = {m["name"]: m["blood"] for m, _ in packages if "blood" in m}
    if not modules:
        return members
    handlers, cases = [], []
    for manifest, root in packages:
        if "blood" not in manifest:
            continue
        member = f"plugin{len(members)}"
        members.append(member)
        copy_tree(root / "src", work / member)
        dependencies = [modules[key] for key in sorted(manifest["dependencies"]) if key in modules]
        add_dependencies(work / member / "package.blood", dependencies)
        if manifest.get("commands"):
            handlers.append(manifest["blood"])
        for _, name, arg, result in commands(manifest):
            cases.append(f'''        "{name}" => {{
            let value = req.decode<{arg}>() ?? return .Some(capillary.invalid())
            let output: {result} = {name}(value)
            .Some(capillary.ok(output))
        }}''')
    add_dependencies(work / "app/package.blood", modules.values())
    if cases:
        add_dependencies(work / "bridge/package.blood", handlers)
        path = work / "bridge/abi.blood"
        source = path.read_text(encoding="utf-8")
        # Both existing call sites run after per-window authorization. Keep the
        # app's normal commit, batch accounting and non-invoke event handling.
        for request in ("item", "req"):
            call = f"app.handle(mut session.state, {request}, mut ui) ?? capillary.invalid()"
            if source.count(call) != 1:
                raise ValueError("Incompatible plugin bridge template.")
            source = source.replace(call, f"if plugin_reply({request}) is .Some(response) "
                                    f"{{ move response }} else {{ {call} }}")
        source += """
priv fn plugin_reply(req: capillary.Request) -> Option<capillary.Reply> {
    if req.kind != .Invoke { return .None }
    match req.name {
""" + "\n".join(cases) + """
        _ => .None
    }
}
"""
        path.write_text(source, encoding="utf-8")
    return members


def stage_web(web, packages, copy_tree):
    for manifest, root in packages:
        generated = bridge(manifest)
        if not generated and "renderer" not in manifest:
            continue
        dest = web / "capillary-plugins" / manifest["name"]
        if dest.exists():
            raise ValueError(f"Plugin would overwrite {dest.relative_to(web)}.")
        dest.parent.mkdir(parents=True, exist_ok=True)
        if "renderer" in manifest:
            copy_tree(root / "renderer", dest, web=True)
        else:
            dest.mkdir()
        for name, contents in generated.items():
            with (dest / name).open("xb") as output:
                output.write(contents.encode("utf-8"))


def compile_helpers(run, packages, system, exe, host_opt, signer):
    helpers = {}
    for manifest, root in packages:
        if "native" not in manifest:
            continue
        if system not in ("windows", "macos") or system not in manifest["native"]:
            raise ValueError(f"No Process helper for {manifest['name']} on {system}.")
        name = helper_name(manifest)
        source = root / manifest["native"][system]
        output = exe.parent / (name + ".exe" if system == "windows" else name)
        if output.name.casefold() == exe.name.casefold() or output.exists():
            raise ValueError(f"Plugin helper conflicts with {output.name}.")
        if system == "windows":
            # Keep intermediate objects and import libraries out of the bundle.
            with tempfile.TemporaryDirectory(dir=exe.parent.parent) as tmp:
                run("cl.exe", "/nologo", "/std:c11", "/utf-8", host_opt, "/MT", source, f"/Fe:{output}", cwd=tmp)
        else:
            run("clang", "-std=c11", host_opt, "-mmacosx-version-min=15", source, "-o", output)
            if signer:
                signing.sign_mac(run, output, signer)
            else:
                run("codesign", "--force", "--sign", "-", output)
            run("codesign", "--verify", "--strict", output)
        helpers[manifest["name"]] = output
    return helpers


def report(packages, web, helpers):
    for manifest, root in packages:
        name = manifest["name"]
        files = web / "capillary-plugins" / name
        size = 0
        if "renderer" in manifest or manifest.get("commands"):
            size = sum(p.stat().st_size for p in files.rglob("*") if p.is_file())
        helper = helpers.get(name)
        native = helper.stat().st_size if helper else 0
        details = [f"{size:,} web", f"{native:,} helper"]
        if "blood" in manifest:
            source = sum(p.stat().st_size for p in (root / "src").rglob("*.blood") if p.is_file())
            details.append(f"{source:,} Blood source bytes, linked size not isolated")
        print(f"Plugin {name}@{manifest['version']} · {size + native:,} bundled file bytes ({', '.join(details)})")
