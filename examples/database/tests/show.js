for (let i=0; i<800; i++) {
  if (document.querySelector("tbody tr")) return {range:document.querySelector("#range").textContent};
  await new Promise(r=>setTimeout(r,25));
}
throw Error(document.body.innerText);
