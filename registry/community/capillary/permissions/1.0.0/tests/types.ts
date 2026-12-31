import { createPermissions, type PermissionState } from "../renderer/index.js";

const access = createPermissions([{
    id: "clipboard", label: "Clipboard", purpose: "Paste text.",
    read: () => "blocked", set: async allowed => { if (allowed) return; }
}, {
    id: "alerts", label: "Notifications", purpose: "Show alerts.",
    read: async () => "unavailable" as const
}]);
const states: readonly PermissionState<"clipboard" | "alerts">[] = access.snapshot();
access.mount(document.body)();
void access.set("clipboard", true);
// @ts-expect-error IDs come from the definition list.
void access.set("files", false);
// @ts-expect-error No truthy coercion.
void access.set("alerts", "yes");
// @ts-expect-error Read-only snapshots.
states[0].status = "allowed";
