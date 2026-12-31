const button = document.querySelector("button");
const statusLine = document.querySelector("output");
const report = document.querySelector("#bulletin");

async function refresh(action) {
  button.disabled = true;
  try {
    const job = await capillary.process.run("capillary-jobs", action);
    switch (job.state) {
      case "succeeded": {
        const bytes = Uint8Array.from(atob(job.base64), c => c.charCodeAt(0));
        report.textContent = new TextDecoder().decode(bytes);
        statusLine.textContent = "Downloaded " + job.bytes + " bytes from the local fixture.";
        break;
      }
      case "idle":
        statusLine.textContent = "No report requested yet.";
        break;
      case "cancelled":
      case "failed":
        statusLine.textContent = "Download " + job.state + ". Check the local fixture and try again.";
        break;
      default:
        statusLine.textContent = job.state === "waiting" ? "Waiting for the external scheduler…" :
          "Download " + job.state + " · " + job.bytes + " bytes";
        setTimeout(() => refresh("status"), 1000);
        return;
    }
  } catch {
    statusLine.textContent = "Helper unavailable. Build the example with network jobs helper --app.";
  }
  button.disabled = false;
}

button.addEventListener("click", () => refresh("submit"));
refresh("status");
