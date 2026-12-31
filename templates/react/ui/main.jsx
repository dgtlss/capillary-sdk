import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";

function Tally() {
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
    <header>
      <h1>Tally</h1>
      <button id="reset" disabled={!count} onClick={() => run("reset")}>Reset</button>
    </header>
    <div><output aria-label="Count">{count ?? 0}</output> / 12</div>
    <ol aria-hidden="true">
      {Array.from({ length: 12 }, (_, i) => <li key={i} className={i < count ? "filled" : ""} />)}
    </ol>
    <footer>
      <button id="undo" disabled={!count} onClick={() => run("undo")}>Undo</button>
      <button id="add" disabled={count === null || count === 12} onClick={() => run("add", 1)}>
        {count === 12 ? "Complete" : "Add one"}
      </button>
    </footer>
    <p role="alert">{error}</p>
  </>;
}

createRoot(document.querySelector("main")).render(<Tally />);
