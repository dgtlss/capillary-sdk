# Word count

Count whitespace-separated runs in one pass through UTF-8 text. Hyphenated words count once. Text without whitespace counts as one word, regardless of script.

## Usage

```js
import { countWords } from "./capillary-plugins/@capillary/word-count/index.js";
const words = await countWords("An open window");
```

## Settings

Add "capillary_word_count.count" to the trusted window’s commands in src/main.blood. The bridge accepts a string and returns an integer. Keep requests within the host’s message size limit. Blood code can call capillary_word_count.count(text) directly.
