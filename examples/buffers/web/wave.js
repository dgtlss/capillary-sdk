const button = document.querySelector("button");
const canvas = document.querySelector("canvas");
const output = document.querySelector("output");
const ctx = canvas.getContext("2d");

async function start() {
  const labels = await capillary.buffer("labels");
  const names = [labels.columns.first, labels.columns.second].map(bytes => new TextDecoder().decode(bytes));
  let next = 0;
  async function draw() {
    button.disabled = true;
    const name = await capillary.invoke("generate", next === 1);
    const { rows, byteLength, columns: { tick, level } } = await capillary.buffer(name);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = "#87efbc";
    ctx.lineWidth = 5;
    ctx.beginPath();
    for (let i = 0; i < rows; i += 512) {
      ctx.lineTo(tick[i] * canvas.width / rows, canvas.height * (.92 - .84 * level[i] / 262144));
    }
    ctx.stroke();
    canvas.setAttribute("aria-label", names[next] + " signal over four periods");
    output.value = names[next] + " · " + rows.toLocaleString() + " samples · " + byteLength / 1048576 + " MiB";
    next = 1 - next;
    button.textContent = "Show " + names[next].toLowerCase();
    button.disabled = false;
  }
  button.onclick = () => draw().catch(showError);
  await draw();
}

function showError(error) { output.value = error.message; }
start().catch(showError);
