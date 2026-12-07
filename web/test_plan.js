// Run with: node web/test_plan.js
const assert = require("node:assert");
const p = require("./static/plan-core.js");

const task = (repeat, date, extra = {}) => ({ repeat, date, time: "09:00", length: 30, ...extra });
const on = (t, key) => p.occurrences(t, key).length;

assert.equal(p.addDays("2026-12-31", 1), "2027-01-01");
assert.equal(p.addMonths("2027-01-31", 1), "2027-02-28");

assert.equal(on(task("once", "2026-12-07"), "2026-12-07"), 1);
assert.equal(on(task("once", "2026-12-07"), "2026-12-08"), 0);
assert.equal(on(task("once", null), "2026-12-07"), 0);
assert.equal(on(task("daily", "2026-12-07"), "2026-12-06"), 0);
assert.equal(on(task("daily", "2026-12-07"), "2027-03-01"), 1);

const gym = task("twice", "2026-12-07", { days: [1, 4] });
assert.deepEqual(["07", "08", "10", "14"].map(d => on(gym, `2026-12-${d}`)), [1, 0, 1, 1]);

const rent = task("monthly", "2027-01-31");
assert.equal(on(rent, "2027-02-28"), 1);
assert.equal(on(rent, "2027-03-31"), 1);
assert.equal(on(rent, "2027-03-28"), 0);
assert.equal(on(task("quarterly", "2026-12-07"), "2027-03-07"), 1);
assert.equal(on(task("quarterly", "2026-12-07"), "2027-01-07"), 0);
assert.equal(on(task("yearly", "2028-02-29"), "2029-02-28"), 1);
assert.equal(on(task("yearly", "2026-12-07"), "2027-12-07"), 1);

// Moving one occurrence leaves the rest, and ticking it follows it.
const moved = p.moveOne({ ...gym, done: { "2026-12-10": true } }, "2026-12-10", "2026-12-11", "18:00");
assert.equal(on(moved, "2026-12-10"), 0);
assert.equal(p.occurrences(moved, "2026-12-11")[0].done, true);
assert.equal(on(moved, "2026-12-14"), 1);

// Moving a series keeps the other weekday of a pair.
const shifted = p.schedule(gym, "2026-12-15", "07:00", "2026-12-10");
assert.deepEqual(shifted.days, [2, 1]);
assert.equal(shifted.date, "2026-12-07");
assert.deepEqual(p.schedule(task("twice", null), "2026-12-07", null).days, [1, 4]);

assert.equal(p.isMissed(task("once", "2026-12-01"), "2026-12-07"), true);
assert.equal(p.isMissed(task("once", "2026-12-01", { done: { "2026-12-01": true } }), "2026-12-07"), false);
assert.equal(p.isMissed(task("daily", "2026-12-01"), "2026-12-07"), false);

const found = p.nowAndNext([task("daily", "2026-12-01"), task("once", "2026-12-07", { time: "11:00" })], "2026-12-07", 555);
assert.equal(found.now.time, "09:00");
assert.equal(found.next.time, "11:00");

console.log("plan tests passed");
