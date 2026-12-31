import { count } from "./bridge.js";

export function countWords(text) {
  if (typeof text !== "string") throw new TypeError("Expected text");
  return count(text);
}
