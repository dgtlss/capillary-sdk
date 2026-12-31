import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";

function Counter() {
  const [count, setCount] = useState(null);
  const [error, setError] = useState("");

  async function run(command, value) {
    setError("");
    try {
      setCount(await capillary.invoke(command, value));
    } catch (cause) {
      setError(cause.message);
    }
  }

  useEffect(() => {
    const stop = capillary.on("changed", setCount);
    run("read");
    return stop;
  }, []);

  return <>
    <div className="stepper">
      <button id="less" aria-label="Decrease" disabled={count === null || count === -999999}
        onClick={() => run("change", -1)}>−</button>
      <output aria-label="Count">{count ?? 0}</output>
      <button id="more" aria-label="Increase" disabled={count === null || count === 999999}
        onClick={() => run("change", 1)}>+</button>
    </div>
    <button id="reset" disabled={!count} onClick={() => run("reset")}>Reset</button>
    <p role="alert">{error}</p>
  </>;
}

createRoot(document.querySelector("main")).render(<Counter />);
