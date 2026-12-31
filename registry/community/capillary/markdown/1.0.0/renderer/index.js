const entities = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

function escape(text) {
  return text.replace(/[&<>"']/g, ch => entities[ch]);
}

function webLink(destination) {
  if (!/^https?:\/\//i.test(destination) || /[\\\u0000-\u0020\u007f]/.test(destination)) return;
  try {
    const url = new URL(destination);
    if (!url.username && !url.password) return url.href;
  } catch {
    return;
  }
}

function inline(line, links) {
  const tokens = /`([^`]+)`|\*\*([^*]+)\*\*|\*([^*]+)\*|!?\[([^\[\]]+)\]\(([^()\s]+)\)/g;
  let html = "";
  let start = 0;
  for (const match of line.matchAll(tokens)) {
    const [raw, code, strong, emphasis, label, destination] = match;
    html += escape(line.slice(start, match.index));
    if (code) html += "<code>" + escape(code) + "</code>";
    else if (strong) html += "<strong>" + escape(strong) + "</strong>";
    else if (emphasis) html += "<em>" + escape(emphasis) + "</em>";
    else {
      const url = links && !raw.startsWith("!") && webLink(destination);
      html += url ? '<a href="' + escape(url) + '" rel="noopener noreferrer">' +
        escape(label) + "</a>" : escape(raw);
    }
    start = match.index + raw.length;
  }
  return html + escape(line.slice(start));
}

export function render(source, { links = false } = {}) {
  if (typeof source !== "string" || typeof links !== "boolean") {
    throw new TypeError("Expected Markdown text and a boolean links option");
  }
  const blocks = [];
  let kind;
  let lines = [];

  function flush() {
    if (kind === "code") blocks.push("<pre><code>" + escape(lines.join("\n")) + "</code></pre>");
    if (kind === "ul") blocks.push("<ul>" + lines.join("") + "</ul>");
    if (kind === "p") blocks.push("<p>" + lines.join("\n") + "</p>");
    kind = undefined;
    lines = [];
  }

  for (const line of source.split(/\r\n?|\n/)) {
    if (kind === "code") {
      if (line.trim() === "```") flush();
      else lines.push(line);
      continue;
    }
    const heading = /^(#{1,6})\s+(.+)$/.exec(line);
    if (!line.trim()) flush();
    else if (/^```[\w+-]*\s*$/.test(line)) {
      flush();
      kind = "code";
    } else if (heading) {
      flush();
      const tag = "h" + heading[1].length;
      blocks.push("<" + tag + ">" + inline(heading[2], links) + "</" + tag + ">");
    } else if (line.startsWith("- ")) {
      if (kind !== "ul") flush();
      kind = "ul";
      lines.push("<li>" + inline(line.slice(2), links) + "</li>");
    } else {
      if (kind !== "p") flush();
      kind = "p";
      lines.push(inline(line, links));
    }
  }
  flush();
  return blocks.join("\n");
}
