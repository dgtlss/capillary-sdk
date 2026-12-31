for (let i = 0; i < 400 && !document.body.dataset.loaded; i++) {
  await new Promise(r => setTimeout(r, 20));
}
if (!document.body.dataset.loaded) throw Error(document.querySelector("#notice").textContent);
const editor = document.querySelector("#code");
return { lines:document.querySelector("#count").textContent, height:editor.scrollHeight, top:editor.scrollTop, width:editor.scrollWidth };
