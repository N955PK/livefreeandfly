const test = require("node:test");
const assert = require("node:assert/strict");
const {mergeFavorites:merge, mergeSettings} = require("../favorites.js");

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
test("pairing adopts the settings of the inviting device", () => {
  assert.deepEqual(mergeSettings({units:"us"}, {units:"us"}, {units:"metric"}), {units:"metric"});
});
test("offline changes merge independently by setting and region", () => {
  const base = {units:"us", clock:"12", area_seattle:"north"};
  assert.deepEqual(mergeSettings(base, {...base,clock:"24"}, {units:"metric",clock:"12",area_seattle:"all"}),
    {units:"metric",clock:"24",area_seattle:"all"});
});
test("choosing the phone publishes even default values and keeps other saved areas", () => {
  const phone = {units:"us", clock:"12", area_seattle:"north"};
  const desktop = {units:"metric", clock:"24", area_seattle:"all", area_hood:"all"};
  assert.deepEqual(mergeSettings({}, phone, desktop), {...phone, area_hood:"all"});
});
test("scanner accepts only a Turbo Snow pairing URL from the current origin", () => {
  const {pairingCode} = require("../favorites.js");
  const origin = "https://test.local", code = "0123456789abcdef";
  const url = origin + "/snow/#link=" + code;
  assert.equal(pairingCode(url, origin), code);
  for (const invalid of [code, url+"1", url+"?x", url.replace("test.local","elsewhere.test"), url.replace("/snow/","/"), "javascript:void(0)"]) {
    assert.equal(pairingCode(invalid, origin), null);
  }
});
