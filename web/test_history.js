// Run with: node web/test_history.js
const assert = require("node:assert");
const h = require("./static/history-core.js");

const goal = (id, extra = {}) => ({ id, name: id, colour: "#000", type: "Work", met: false, inactive: false, slots: [{ day: 1, start: 540, end: 720 }], ...extra });
const on = (y, m, d) => new Date(y, m - 1, d, 12);

// 2026-12-06 is a Sunday. Working days are Mon-Fri, so the last is Friday.
assert.equal(h.lastWorkingDay([0, 6]), 5);
assert.equal(h.lastWorkingDay([]), 6);
assert.equal(h.lastWorkingDay([0, 1, 2, 3, 4, 5, 6]), 6);
assert.equal(h.lastWorkingDay([0, 5, 6]), 4);
assert.equal(h.periodOf(on(2026, 12, 9)), "2026-12-06");
assert.equal(h.periodOf(on(2026, 12, 11)), "2026-12-06"); // Friday itself
assert.equal(h.periodOf(on(2026, 12, 12)), "2026-12-13"); // Saturday is after the last working day
assert.equal(h.periodOf(on(2026, 12, 13)), "2026-12-13");
assert.equal(h.periodOf(on(2026, 12, 12), []), "2026-12-06"); // A working Saturday ends the week
assert.equal(h.savedOnOf("2026-12-06"), "2026-12-11");
assert.equal(h.savedOnOf("2026-12-06", []), "2026-12-12");

// Nothing is kept until there are goals; a draft follows the goals.
assert.equal(h.advance(null, [], on(2026, 12, 7)), null);
let hist = h.advance(null, [goal("a")], on(2026, 12, 7));
assert.equal(hist.weeks.length, 0);
assert.equal(hist.draft.week, "2026-12-06");
assert.equal(h.advance(hist, [goal("a")], on(2026, 12, 8)), hist);

// The next week finalizes the draft as it stood.
hist = h.advance(hist, [goal("a"), goal("b", { inactive: true, slots: [] })], on(2026, 12, 10));
const b = goal("b", { inactive: true, slots: [] });
hist = h.advance(hist, [goal("a"), b], on(2026, 12, 14));
assert.equal(hist.weeks.length, 1);
assert.equal(hist.weeks[0].week, "2026-12-06");
assert.equal(hist.weeks[0].savedOn, "2026-12-11");
assert.equal(hist.weeks[0].goals.length, 2);
assert.equal(hist.draft.week, "2026-12-13");

// A week the same as the one before is not saved; one that differs is.
hist = h.advance(hist, [goal("a"), b], on(2026, 12, 21));
assert.equal(hist.weeks.length, 1);
hist = h.advance(hist, [goal("a", { slots: [{ day: 1, start: 540, end: 780 }] }), b], on(2026, 12, 23));
hist = h.advance(hist, [goal("a", { slots: [{ day: 1, start: 540, end: 780 }], activity: [{ from: "2026-12-07" }] }), b], on(2026, 12, 28));
assert.equal(hist.weeks.length, 2);
assert.equal(hist.weeks[1].goals[0].slots[0][2], 780);
// A change after the last working day belongs to the next week's calendar.
hist = h.advance(hist, [goal("a", { met: true, metOn: "2026-12-26", activity: [{ from: "2026-12-07" }] }), b], on(2027, 1, 2));
assert.equal(hist.draft.week, "2027-01-03");
hist = h.advance(hist, [goal("a", { met: true, metOn: "2026-12-26", activity: [{ from: "2026-12-07" }] }), b], on(2027, 1, 12));
assert.equal(hist.weeks.length, 3);
assert.equal(hist.weeks[2].goals[0].state, "completed");
assert.deepEqual(hist.weeks[2].goals[0].slots, []);

const lines = h.timelines(hist);
assert.equal(lines.length, 1);
assert.deepEqual(lines[0].changes.map(c => [c.state, c.hours]), [["active", 3], ["active", 4], ["completed", 0]]);
assert.equal(lines[0].state, "completed");
assert.equal(lines[0].metOn, "2026-12-26");
assert.equal(lines[0].days, 19);

// Deleting keeps a goal that had hours in a saved week; one that never did is forgotten.
const kept = h.forget(hist, goal("a"), "2027-01-06");
assert.equal(kept.deleted.a, "2027-01-06");
assert.equal(h.forget(hist, goal("zzz"), "2027-01-06"), hist);
assert.equal(h.forget(hist, goal("b"), "2027-01-06"), hist); // b had no hours
const after = h.advance(h.advance(kept, [b], on(2027, 1, 20)), [b], on(2027, 1, 27));
assert.equal(h.timelines(after)[0].deleted, "2027-01-06");
assert.equal(after.weeks.length, 4); // The calendar without it is a change too.
console.log("history ok");
{
  const a = goal("a");
  const first = h.advance(null, [a], on(2026, 12, 7));
  const lines = h.timelines(first, true);
  assert.equal(lines.length, 1);
  assert.equal(lines[0].unsaved, true);
  assert.equal(lines[0].changes[0].pending, true);
  assert.equal(h.timelines(first).length, 0);
}
