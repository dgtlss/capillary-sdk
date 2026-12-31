const form = document.querySelector("form");
const note = document.querySelector("textarea");
const button = document.querySelector("button");
const statusLine = document.querySelector("output");
const image = document.querySelector("img");
const draft = document.querySelector("#draft");
const caption = document.querySelector("figcaption");

async function service(op, fields = {}) {
  const reply = await capillary.process.run("cap-servicekit", { op, ...fields });
  if (!reply.ok) throw new Error(op + " failed (" + reply.error + ")");
  return reply;
}

async function updateCount() {
  const { files } = await service("index");
  const count = files.filter(file => file.name.endsWith(".zip")).length;
  document.querySelector("#count").textContent = count + (count === 1 ? " proof" : " proofs");
}

function showDraft() {
  draft.textContent = note.value;
  draft.hidden = false;
  image.hidden = true;
  caption.textContent = "Draft preview";
}

note.addEventListener("input", showDraft);
form.addEventListener("submit", async event => {
  event.preventDefault();
  button.disabled = note.readOnly = true;
  statusLine.textContent = "Creating local files…";
  const name = "proof-" + Date.now();
  const pdf = name + ".pdf", png = name + ".png";
  try {
    await service("pdf.create", { text: note.value, output: pdf });
    await service("pdf.render", { name: pdf, output: png, pixels: 960 });
    await service("zip", { names: [pdf, png], output: name + ".zip" });
    // Each non-final chunk is a multiple of three bytes, so its base64 has no padding.
    let data = "", offset = 0;
    for (;;) {
      const chunk = await service("read", { name: png, offset, length: 192 * 1024 });
      data += chunk.data;
      if (chunk.eof) break;
      offset = chunk.next;
    }
    image.src = "data:image/png;base64," + data;
    draft.hidden = true;
    image.hidden = false;
    caption.textContent = "Saved PDF · Page 1";
    statusLine.textContent = "Saved " + name + ".zip in the app’s ServiceKit folder.";
    await updateCount();
  } catch (error) {
    statusLine.textContent = error.message;
  } finally {
    button.disabled = note.readOnly = false;
  }
});

showDraft();
updateCount().catch(() => {
  statusLine.textContent = "Build this example with capillary servicekit build --app to include the helper.";
});
