import assert from "node:assert/strict";
import { render } from "../renderer/index.js";

assert.equal(render(""), "");
assert.equal(render("# Hello\r\n\n*a* **b**\rc\n- x\n- `*y*`\n### h"),
  "<h1>Hello</h1>\n<p><em>a</em> <strong>b</strong>\nc</p>\n<ul><li>x</li><li><code>*y*</code></li></ul>\n<h3>h</h3>");
assert.equal(render("```js\n<b> & **x**\n```\nplain"),
  "<pre><code>&lt;b&gt; &amp; **x**</code></pre>\n<p>plain</p>");
assert.equal(render("```\n# x"), "<pre><code># x</code></pre>");
assert.equal(render("<script>'\"&"), "<p>&lt;script&gt;&#39;&quot;&amp;</p>");
const link = "[a<b](https://example.org/?a=1&b=2)";
assert.doesNotMatch(render(link), /<a /);
assert.equal(render(link, { links: true }),
  '<p><a href="https://example.org/?a=1&amp;b=2" rel="noopener noreferrer">a&lt;b</a></p>');
for (const url of ["javascript:alert", "file:///a", "//host", "https://user@host",
  "JaVaScRiPt&#58;x", "data:text/html,foo", "https://", "https://host\\evil"]) {
  assert.doesNotMatch(render("[x](" + url + ")", { links: true }), /<a /);
}
assert.doesNotMatch(render("![x](https://host)", { links: true }), /<img|<a /);
assert.throws(() => render("x", { links: "false" }), TypeError);
