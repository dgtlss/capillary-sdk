const tail = await capillary.invoke("trace.window", {mode: "tail", at: 0});
if (tail.demo || tail.name !== "sample file.log" || !tail.rows.length || "path" in tail)
  throw Error("Trace did not open the selected host file");
return {name: tail.name, rows: tail.rows.length};
