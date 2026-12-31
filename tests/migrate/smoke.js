document.querySelector("button").click();
const output = document.querySelector("output");
for (let i = 0; i < 100 && output.value !== "pong"; i++) {
  await new Promise(resolve => setTimeout(resolve, 20));
}
if (output.value !== "pong") throw new Error("Converted preload call failed");
const code = await window.save().then(() => "allowed", e => e.code);
if (code !== "not_migrated") throw new Error("Unexpected handler reply " + code);
const denied = await capillary.invoke("cap.clipboard.read").then(() => "allowed", e => e.code);
if (denied !== "forbidden") throw new Error("Unexpected clipboard access");
return { ping: output.value, save: code, clipboard: denied };
