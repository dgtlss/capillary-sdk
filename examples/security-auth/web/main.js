import { oauth } from "./capillary-plugins/@capillary/oauth/index.js";
import { passkeys } from "./capillary-plugins/@capillary/passkeys/index.js";

const options = { host: "login.example.com", scheme: "com.example.desktop" };
const keys = passkeys(options);
const actions = { oauth: oauth(options).signIn, register: keys.register, authenticate: keys.authenticate };
const output = document.querySelector("output");
const cancel = document.querySelector("#cancel");

for (const [id, run] of Object.entries(actions)) {
  document.getElementById(id).onclick = async () => {
    const controller = new AbortController();
    for (const name of Object.keys(actions)) document.getElementById(name).disabled = true;
    cancel.disabled = false;
    cancel.onclick = () => controller.abort();
    output.value = "Waiting for the browser…";
    try {
      const session = await run(controller.signal);
      cancel.disabled = true;
      const result = await capillary.http.request("https://" + options.host + "/desktop/me", {
        method: "POST", contentType: "application/json", body: JSON.stringify({ session }),
      });
      if (result.status !== 200) throw new Error();
      output.value = "Signed in as " + JSON.parse(result.body).name;
    } catch {
      output.value = controller.signal.aborted ? "Cancelled." : "Sign-in failed. Please try again.";
    } finally {
      cancel.disabled = true;
      cancel.onclick = null;
      for (const name of Object.keys(actions)) document.getElementById(name).disabled = false;
    }
  };
}
