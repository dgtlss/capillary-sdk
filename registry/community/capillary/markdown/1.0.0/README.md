# Markdown

Render a small Markdown subset as escaped HTML with optional web links.

## Usage

```sh
./capillary add @capillary/markdown --trust
```

```js
import { render } from "./capillary-plugins/@capillary/markdown/index.js";

const html = render("# Notes\n\n- **Draft**\n- [Site](https://example.org)", {
  links: true
});
const article = document.querySelector("article");
if (article) article.innerHTML = html;
```

## Settings

No Capillary services, permissions or configuration are required.

The `links` option defaults to false. Set it to true to render absolute
HTTP(S) links without credentials. The renderer escapes HTML and treats
other destinations as text. Opening external links is still subject to your
app's navigation policy. Insert the result only as HTML body content.

Supported blocks include # through ###### headings, paragraphs, flat dash
lists and triple-backtick code fences on separate lines (optional language
name). Inline syntax includes single-backtick code, *emphasis*, **strong**
and simple links without parentheses in the URL. Inline formatting is
single-line and non-nesting. This is a limited dialect. It has no raw HTML,
image loading, reference links or CommonMark compatibility guarantee.

## Tests

Run `node --experimental-default-type=module tests/test.mjs` with Node 22 from this directory. On Node 26, run `node tests/test.mjs`.
