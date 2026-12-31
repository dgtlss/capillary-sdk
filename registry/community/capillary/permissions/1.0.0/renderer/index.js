const labels = new Map([
    ["allowed", "Allowed"],
    ["blocked", "Blocked"],
    ["unknown", "Unknown"],
    ["unavailable", "Unavailable"]
]);

function describe(entry) {
    const { id, label, purpose, status, pending, error, set } = entry;
    const editable = !!set && !pending && (status === "allowed" || status === "blocked");
    return { id, label, purpose, status, pending, error, managed: !!set, editable };
}

export function createPermissions(definitions) {
    if (!Array.isArray(definitions) || !definitions.length) {
        throw new TypeError("Provide at least one permission");
    }
    const entries = new Map();
    for (const { id, label, purpose, read, set } of definitions) {
        if (typeof id !== "string" || !/^[a-zA-Z][a-zA-Z0-9_.-]{0,63}$/.test(id) || entries.has(id)) {
            throw new TypeError("Expected unique permission IDs");
        }
        if (typeof label !== "string" || !label.trim() || typeof purpose !== "string" || !purpose.trim() ||
            typeof read !== "function" || (set !== undefined && typeof set !== "function")) {
            throw new TypeError("Provide a label, purpose, read hook and optional set hook");
        }
        entries.set(id, { id, label, purpose, read, set, status: "unknown", pending: null, error: null });
    }

    let view;
    const snapshot = () => Array.from(entries.values(), describe);

    async function update(entry, allowed) {
        const { read, set } = entry;
        entry.pending = allowed === undefined ? "checking" : "changing";
        entry.status = "unknown";
        entry.error = null;
        view?.render(describe(entry));
        if (allowed !== undefined) {
            try {
                await set(allowed);
            } catch {
                entry.error = "change-failed";
            }
        }
        // A hook can reject after a partial write. Always check the effective state.
        try {
            const status = await read();
            if (!labels.has(status)) throw new TypeError("Invalid permission status");
            entry.status = status;
            if (allowed !== undefined && status !== (allowed ? "allowed" : "blocked")) {
                entry.error = "change-failed";
            }
        } catch {
            entry.error = "check-failed";
        }
        entry.pending = null;
        const result = describe(entry);
        view?.render(result);
        return result;
    }

    async function refresh() {
        const idle = [...entries.values()].filter(entry => !entry.pending);
        await Promise.all(idle.map(entry => update(entry)));
        return snapshot();
    }

    async function set(id, allowed) {
        if (typeof allowed !== "boolean") throw new TypeError("Expected a boolean choice");
        const entry = entries.get(id);
        if (!entry || !describe(entry).editable) throw new Error("Permission cannot be changed");
        if ((entry.status === "allowed") === allowed) return describe(entry);
        return update(entry, allowed);
    }

    function mount(container) {
        if (view) throw new Error("Unmount the current permissions panel first");
        view = panel(container, snapshot(), refresh, set);
        void refresh();
        const mounted = view;
        return () => {
            if (mounted === view) {
                view = undefined;
                mounted.remove();
            }
        };
    }

    return { snapshot, refresh, set, mount };
}

function panel(container, initial, refresh, set) {
    const doc = container.ownerDocument;
    function add(parent, tag, className, text = "") {
        const node = doc.createElement(tag);
        node.className = "cap-permissions" + className;
        node.textContent = text;
        if (tag === "button") node.type = "button";
        parent.appendChild(node);
        return node;
    }
    const root = add(container, "section", "");
    root.setAttribute("aria-label", "App permissions");
    const header = add(root, "header", "-header");
    add(header, "h2", "-title", "App permissions");
    const check = add(header, "button", "-button", "Refresh");
    check.addEventListener("click", () => {
        if (!busy.size) void refresh();
    });
    add(root, "p", "-intro", "These choices control what this app uses. System permissions stay unchanged.");
    const list = add(root, "ul", "-list");
    list.setAttribute("role", "list");
    const rows = new Map();
    const busy = new Set();
    for (const item of initial) {
        const row = add(list, "li", "-row");
        const info = add(row, "div", "-info");
        add(info, "h3", "-label", item.label);
        add(info, "p", "-purpose", item.purpose);
        const controls = add(row, "div", "-controls");
        const status = add(controls, "span", "-status");
        status.setAttribute("role", "status");
        status.setAttribute("aria-atomic", "true");
        add(status, "span", "-sr", item.label + ". ");
        const message = add(status, "span", "-message");
        const button = item.managed ? add(controls, "button", "-button") : null;
        if (button) {
            button.addEventListener("click", () => {
                const current = rows.get(item.id)?.state;
                if (current?.editable) void set(item.id, current.status === "blocked");
            });
        } else {
            add(controls, "span", "-readonly", "View only");
        }
        rows.set(item.id, { message, button });
        render(item);
    }

    function render(state) {
        const row = rows.get(state.id);
        row.state = state;
        if (state.pending) busy.add(state.id);
        else busy.delete(state.id);
        check.setAttribute("aria-disabled", String(busy.size > 0));
        let text = labels.get(state.status);
        if (state.pending) text = state.pending === "checking" ? "Checking…" : "Updating…";
        if (state.error === "check-failed") text = "Couldn’t check access. Try Refresh.";
        if (state.error === "change-failed") text += ". Couldn’t confirm the change. Try Refresh.";
        row.message.textContent = text;
        row.message.setAttribute("data-status", state.error ? "error" : state.status);
        if (row.button) {
            // Preserve focus during writes and refreshes, including failed checks.
            const action = state.editable ? (state.status === "allowed" ? "Block" : "Allow") : "Change";
            row.button.textContent = action;
            row.button.setAttribute("aria-label", action + " " + state.label);
            row.button.setAttribute("aria-disabled", String(!state.editable));
        }
    }
    return { render, remove() { rows.clear(); root.remove(); } };
}
