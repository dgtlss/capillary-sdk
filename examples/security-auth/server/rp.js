import { credential } from "./webauthn.js";

// Served at the relying party, never loaded into the Capillary renderer.
const button = document.querySelector("button");
const error = () => { document.querySelector("[role=alert]").textContent = "Sign-in failed. Start again in the desktop app."; };
try {
  const response = await fetch("/desktop/options");
  if (!response.ok) throw new Error();
  const { action, options } = await response.json();
  button.textContent = action === "register" ? "Create a passkey" : "Sign in with a passkey";
  button.disabled = false;
  button.onclick = async () => {
    button.disabled = true;
    try {
      const evidence = await credential("login.example.com", action, options);
      const result = await fetch("/desktop/verify", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(evidence),
      });
      if (!result.ok) throw new Error();
      const { url } = await result.json();
      if (!url.startsWith("com.example.desktop:/desktop/" + action + "?")) throw new Error();
      const link = document.createElement("a");
      link.href = url;
      link.textContent = "Return to the desktop app";
      button.replaceWith(link);
    } catch { error(); }
  };
} catch { error(); }
