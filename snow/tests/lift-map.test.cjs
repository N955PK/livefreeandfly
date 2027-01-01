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

test("the summit projects above the base regardless of route order or compass bearing", () => {
  for (const [x,y] of [[0,1],[1,0],[0,-1],[-1,0],[3,4],[-3,4]]) {
    for (const points of [[0,0,x,y],[x,y,0,0]]) {
      const angle = match.uphillAngle([{points}], (a,b)=>a*x+b*y);
      assert.ok(Math.abs(x*Math.cos(angle)-y*Math.sin(angle)) < 1e-9);
      assert.ok(x*Math.sin(angle)+y*Math.cos(angle) < 0);
    }
  }
  assert.equal(match.uphillAngle([{points:[0,0,3,4]}], ()=>10), 0);
});
