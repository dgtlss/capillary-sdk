import assert from "node:assert/strict";
import { countWords } from "../renderer/index.js";

globalThis.capillary = {
  async invoke(name, text) {
    assert.equal(name, "capillary_word_count.count");
    assert.equal(text, "one two");
    return 2;
  },
};
assert.equal(await countWords("one two"), 2);
assert.throws(() => countWords(3), TypeError);
