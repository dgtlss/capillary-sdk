export function clipboard(desktop = capillary) {
  const board = desktop.clipboard;
  return Object.freeze({
    async copyLines(lines) {
      if (!Array.isArray(lines) || !lines.length) throw new TypeError("Expected at least one line");
      for (const line of lines) {
        if (typeof line !== "string" || /[\r\n\0]/.test(line))
          throw new TypeError("Expected plain text lines without line breaks or NUL");
      }
      await board.writeText(lines.join("\n"));
    },
    async pasteLines() {
      const text = await board.readText();
      return text === null ? undefined : text.split(/\r\n?|\n/);
    },
    async copyJSON(value) {
      const text = JSON.stringify(value);
      if (text === undefined) throw new TypeError("Expected a JSON value");
      await board.writeText(text);
    },
    async pasteJSON() {
      const text = await board.readText();
      if (text === null) return undefined;
      try {
        return JSON.parse(text);
      } catch {
        throw new SyntaxError("Clipboard text is not valid JSON");
      }
    },
  });
}
