const test = require("node:test");
const assert = require("node:assert/strict");
const merge = require("../favorites.js");

test("an unchanged browser follows the other device's order and deletions", () => {
  assert.deepEqual(merge(["a","b","c"], ["a","b","c"], ["c","a"]), ["c","a"]);
});
test("merge offline changes without restoring deletions on either device", () => {
  assert.deepEqual(merge(["a","b","c"], ["a","c","d"], ["b","c","e"]), ["c","e","d"]);
});
test("local reorder preserves the position of concurrent remote additions", () => {
  assert.deepEqual(merge(["a","b","c"], ["c","b","a"], ["a","x","c"]), ["c","x","a"]);
});
test("an addition is idempotent if the save reply was lost", () => {
  assert.deepEqual(merge(["a"], ["a","b"], ["a","b"]), ["a","b"]);
});
