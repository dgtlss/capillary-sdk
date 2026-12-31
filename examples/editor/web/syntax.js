// Tokenize only the rows being drawn. All document text reaches the DOM as text nodes.
const Syntax = (() => {
  const languages = {
    ts:"TypeScript", tsx:"TypeScript", js:"JavaScript", jsx:"JavaScript", mjs:"JavaScript",
    blood:"Blood", py:"Python", rs:"Rust", swift:"Swift", json:"JSON", css:"CSS",
    html:"HTML", go:"Go", rb:"Ruby", c:"C", h:"C", cpp:"C++", java:"Java", sh:"Shell"
  };
  const keywords = new Set(("as async await break case catch class const continue def defer do else enum export " +
    "extends false finally fn for from function if impl import in interface is let match move mut namespace " +
    "new None null of pass priv pub public private return self static struct switch this throw true try " +
    "type undefined use var void while yield default func guard protocol package end True False").split(" "));
  const types = new Set("number bool boolean string str u64 u32 i64 i32 f32 f64 int float double any unknown".split(" "));
  const tokens = /\/\/.*|\/\*.*?(?:\*\/|$)|#.*|"(?:\\.|[^"\\])*"?|'(?:\\.|[^'\\])*'?|`(?:\\.|[^`\\])*`?|[a-zA-Z_$][\w$]*|\b(?:0x[\da-fA-F]+|\d+(?:\.\d+)?)|[+\-*/%=<>!&|?]+/g;
  function kind(word, tail) {
    if (/^(?:\/\/|\/\*|#)/.test(word)) return "comment";
    if (/^["'`]/.test(word)) return "str";
    if (/^\d/.test(word)) return "num";
    if (keywords.has(word)) return "kw";
    if (types.has(word) || /^[A-Z][a-z]/.test(word)) return "type";
    if (/^[A-Za-z_$]/.test(word)) return /^\s*\(/.test(tail) ? "fn" : "";
    return "op";
  }
  function highlight(node, line, pattern, enabled) {
    if (line.length > 12000) { node.textContent = line; return; }
    const matches = pattern ? [...line.matchAll(pattern)] : [];
    let index = 0;
    function add(start, end, style) {
      if (start >= end) return;
      const target = style ? document.createElement("span") : node;
      if (style) { target.className = style; node.append(target); }
      while (index < matches.length && matches[index].index < end) {
        const hit = matches[index];
        if (hit.index > start) target.append(line.slice(start, hit.index));
        const mark = document.createElement("mark");
        const stop = hit.index + hit[0].length;
        mark.textContent = line.slice(Math.max(start, hit.index), Math.min(stop, end));
        target.append(mark);
        start = stop;
        if (stop > end) return;
        index++;
      }
      if (start < end) target.append(line.slice(start, end));
    }
    let pos = 0;
    if (enabled) {
      for (const token of line.matchAll(tokens)) {
        const end = token.index + token[0].length;
        add(pos, token.index, "");
        add(token.index, end, kind(token[0], line.slice(end, end + 8)));
        pos = end;
      }
    }
    add(pos, line.length, "");
  }

  function symbols(text) {
    const list = [];
    const declaration = /^[ \t]*(?:(?:pub|priv|public|private|export|default|async|static)\s+)*(function|def|fn|func|class|struct|interface|enum|type|const|let|var)\s+([\w$]+)/gm;
    for (const m of text.matchAll(declaration)) {
      const value = /^(const|let|var)$/.test(m[1]);
      if (value && /^\s/.test(m[0])) continue;
      const kind = value ? "value" : /^(function|def|fn|func)$/.test(m[1]) ? "fn" : "type";
      list.push({ name:m[2], kind, pos:m.index });
      if (list.length === 500) break;
    }
    return list;
  }
  return { languages, highlight, symbols, tokens, kind };
})();
