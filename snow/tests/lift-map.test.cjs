const test = require("node:test");
const assert = require("node:assert/strict");
const match = require("../lift-map.js");
const routes = require("../data/lifts.json");

test("Matches normalize names, accents and chair numbers within a resort", () => {
  assert.deepEqual(match("test", [["KT22 Express"],["L'Étoile"],["Cornice Express"],["Chair 4"]],
    ["#6 Cornice Express","KT-22 Express","L’Etoile","Chair 4 · West Side"]), [1,2,0,3]);
});
test("Unknown names and ambiguous matches cannot borrow another lift's status", () => {
  assert.deepEqual(match("test", [["Summit"],["North"],[""],["A"],["A"],["Gold"]],
    ["Summit Express","Summit Chair","North Bowl","A","Gold","Gold"]), [-1,-1,-1,-1,-1,-1]);
});
test("The same gondola uses each side's own report", () => {
  for (const [key,destination] of [["alpine","Palisades"],["palisades","Alpine"]]) {
    const i=routes[key].findIndex(([name])=>name==="Base to Base Gondola");
    assert.equal(match(key,routes[key],["Base to Base Gondola to "+destination])[i],0);
  }
});
