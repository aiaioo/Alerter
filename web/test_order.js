// Run with: node test_order.js
const assert = require("node:assert");
Object.assign(globalThis, require("./static/plan-core.js"));
Object.assign(globalThis, require("./static/routine-core.js"));
const { goalsInOrder } = require("./static/goal-order.js");

const today = "2026-12-21";
const goals = [
  { id: "rest" },
  { id: "done", met: true, due: "2026-12-22" },
  { id: "repeats", type: "Habit-forming", target: { amount: 3, unit: "times", per: "week" } },
  { id: "month", due: "2027-01-21" },
  { id: "fortnight", due: "2027-01-04" },
  { id: "week", due: "2026-12-28" },
  { id: "overdue", due: "2026-12-01" },
  { id: "later", due: "2027-01-22" },
  { id: "second" },
  { id: "first", due: "2026-12-22" },
  { id: "risk", due: "2027-03-01" },
];
const ids = goalsInOrder(goals, { today, atRisk: new Set(["risk"]), priorities: ["first", "second"] }).map(g => g.id);
assert.deepStrictEqual(ids, ["risk", "first", "second", "overdue", "week", "fortnight", "month", "repeats", "rest", "later", "done"]);
assert.strictEqual(goals[0].id, "rest"); // the list given is left as it is
console.log("ok");
