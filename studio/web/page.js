"use strict";

// The builder and exported webview use this same renderer. Draft strings are always text.
function mountPage(root, design) {
  const controls = ["toolbar", "sidebar", "settings"].flatMap(region=>design.window[region]);
  const values = new Map(controls.map(c=>[c,c.value]));
  const element = (parent,tag,text) => {
    const node = document.createElement(tag);
    if (text!==undefined) node.textContent = text;
    parent.append(node);
    return node;
  };
  const button = (parent,text,action) => {
    const node = element(parent,"button",text);
    node.type = "button";
    node.onclick = action;
    return node;
  };
  function filter() {
    const terms = controls.filter(c=>c.enabled && c.kind==="search").map(c=>values.get(c).toLowerCase());
    const hide = controls.some(c=>c.enabled && c.kind==="toggle" && values.get(c)==="true");
    for (const li of root.querySelectorAll("li")) {
      li.hidden = (hide && li.querySelector("input").checked) ||
        !terms.every(term=>li.textContent.toLowerCase().includes(term));
    }
  }
  function checklist(parent,{label,value}) {
    element(parent,"strong",label);
    const list = element(parent,"ul");
    const add = text=>{
      const li = element(list,"li"), row = element(li,"label");
      const check = element(row,"input");
      check.type = "checkbox";
      check.onchange = filter;
      element(row,"span",text);
    };
    for (const line of value.split("\n")) if (line.trim()) add(line.trim());
    const form = element(parent,"form");
    const input = element(form,"input");
    input.placeholder = "New item";
    input.setAttribute("aria-label","New item for "+label);
    input.maxLength = 256;
    element(form,"button","Add").type = "submit";
    form.onsubmit = event=>{
      event.preventDefault();
      if (!input.value.trim()) return;
      add(input.value.trim());
      input.value = "";
      filter();
      input.focus();
    };
  }
  function counter(parent,{label,value}) {
    parent.className = "stepper";
    element(parent,"strong",label);
    const less = button(parent,"−",()=>{ output.value = Number(output.value)-1; });
    less.setAttribute("aria-label","Decrease "+label);
    const output = element(parent,"output",String(Number(value)||0));
    const more = button(parent,"+",()=>{ output.value = Number(output.value)+1; });
    more.className = "increment";
    more.setAttribute("aria-label","Increase "+label);
  }
  let status;
  function reset() {
    root.replaceChildren();
    root.dataset.accent = design.accent;
    for (const block of design.blocks) {
      const row = element(root,"div");
      row.dataset.block = block.kind;
      switch (block.kind) {
        case "Heading": element(row,"h2",block.label); break;
        case "Paragraph": element(row,"p",block.label); break;
        case "Checklist": checklist(row,block); break;
        case "Counter": counter(row,block); break;
        case "Notes": element(element(row,"label",block.label),"textarea").value = block.value; break;
        case "Reset": button(row,block.label,reset); break;
      }
    }
    status = element(root,"div");
    status.setAttribute("role","status");
    filter();
  }
  function control(c,value) {
    values.set(c,value);
    switch (c.action) {
      case "Increment": root.querySelector(".increment")?.click(); break;
      case "Clear completed":
        root.querySelectorAll("li input:checked").forEach(node=>node.closest("li").remove());
        break;
      case "Reset page": reset(); break;
    }
    filter();
    status.textContent = c.label + (value ? " · "+value : "");
  }
  reset();
  return {control};
}
