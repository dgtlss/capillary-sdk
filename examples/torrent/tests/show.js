for(let i=0;i<1200;i++){
  if(document.body.dataset.loaded && document.querySelector(".cap-grid-cell")?.textContent) {
    return {kind:document.body.dataset.loaded, rows:document.querySelector("#count").textContent};
  }
  await new Promise(resolve=>setTimeout(resolve,25));
}
throw Error(document.querySelector("#notice").textContent+" "+document.body.innerText.slice(-220));
