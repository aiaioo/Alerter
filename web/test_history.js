// Run with: node web/test_history.js
const assert = require("node:assert");
const h = require("./static/history-core.js");

const goal = (id, extra = {}) => ({ id, name: id, colour: "#000", type: "Work", met: false, inactive: false, slots: [{ day: 1, start: 540, end: 720 }], ...extra });
const on = (y, m, d) => new Date(y, m - 1, d, 12);

// 2026-12-07 is a Monday. A week is the Monday to Sunday it is in, until midnight after Sunday.
assert.equal(h.periodOf(on(2026, 12, 7)), "2026-12-07");
assert.equal(h.periodOf(on(2026, 12, 9)), "2026-12-07");
assert.equal(h.periodOf(on(2026, 12, 12)), "2026-12-07"); // Saturday still belongs to it
assert.equal(h.periodOf(on(2026, 12, 13)), "2026-12-07"); // so does Sunday, to its last minute
assert.equal(h.periodOf(new Date(2026, 11, 13, 23, 59, 59)), "2026-12-07");
assert.equal(h.periodOf(new Date(2026, 11, 14, 0, 0, 0)), "2026-12-14"); // and then the next week begins
assert.equal(h.savedOnOf("2026-12-07"), "2026-12-13"); // saved at the end of Sunday
assert.equal(h.savedOnOf("2026-12-28"), "2027-01-03");

// Nothing is kept until there are goals; a draft follows the goals.
assert.equal(h.advance(null, [], on(2026, 12, 7)), null);
let hist = h.advance(null, [goal("a")], on(2026, 12, 7));
assert.equal(hist.weeks.length, 0);
assert.equal(hist.draft.week, "2026-12-07");
assert.equal(h.advance(hist, [goal("a")], on(2026, 12, 8)), hist);

// The next week finalizes the draft as it stood.
hist = h.advance(hist, [goal("a"), goal("b", { inactive: true, slots: [] })], on(2026, 12, 10));
const b = goal("b", { inactive: true, slots: [] });
hist = h.advance(hist, [goal("a"), b], on(2026, 12, 14));
assert.equal(hist.weeks.length, 1);
assert.equal(hist.weeks[0].week, "2026-12-07");
assert.equal(hist.weeks[0].savedOn, "2026-12-13");
assert.equal(hist.weeks[0].goals.length, 2);
assert.equal(hist.draft.week, "2026-12-14");

// A week the same as the one before is not saved; one that differs is.
hist = h.advance(hist, [goal("a"), b], on(2026, 12, 21));
assert.equal(hist.weeks.length, 1);
hist = h.advance(hist, [goal("a", { slots: [{ day: 1, start: 540, end: 780 }] }), b], on(2026, 12, 23));
hist = h.advance(hist, [goal("a", { slots: [{ day: 1, start: 540, end: 780 }], activity: [{ from: "2026-12-07" }] }), b], on(2026, 12, 28));
assert.equal(hist.weeks.length, 2);
assert.equal(hist.weeks[1].goals[0].slots[0][2], 780);
// A change on the Sunday still belongs to that week; the next week's calendar starts on its Monday.
hist = h.advance(hist, [goal("a", { met: true, metOn: "2026-12-26", activity: [{ from: "2026-12-07" }] }), b], on(2027, 1, 3));
assert.equal(hist.draft.week, "2026-12-28");
assert.equal(hist.weeks.length, 2);
hist = h.advance(hist, [goal("a", { met: true, metOn: "2026-12-26", activity: [{ from: "2026-12-07" }] }), b], on(2027, 1, 4));
assert.equal(hist.draft.week, "2027-01-04");
hist = h.advance(hist, [goal("a", { met: true, metOn: "2026-12-26", activity: [{ from: "2026-12-07" }] }), b], on(2027, 1, 12));
assert.equal(hist.weeks.length, 3);
assert.equal(hist.weeks[2].goals[0].state, "completed");
assert.deepEqual(hist.weeks[2].goals[0].slots, []);
// A saved week is never changed: later calendars, or a clock set back, leave it as it was.
const frozen = JSON.stringify(hist.weeks);
const probe = h.advance(hist, [goal("a", { slots: [{ day: 3, start: 0, end: 60 }] }), b], on(2027, 1, 13));
assert.equal(JSON.stringify(probe.weeks.slice(0, 3)), frozen);
assert.equal(h.advance(hist, [goal("q")], on(2026, 12, 1)), hist); // a clock set back changes nothing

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
// How far back there are hours to look at: to the earliest week gone by that has any.
const entry = (week, slots) => ({ week, goals: [{ id: "a", slots }] });
const some = [[1, 540, 600]];
assert.equal(h.weeksOfHistory(undefined, "2027-01-02"), 0);
assert.equal(h.weeksOfHistory({ weeks: [], draft: entry("2026-12-28", some) }, "2027-01-02"), 0);
assert.equal(h.weeksOfHistory({ weeks: [entry("2026-12-07", []), entry("2026-12-14", some)], draft: entry("2026-12-28", some) }, "2027-01-02"), 2);
assert.equal(h.weeksOfHistory({ weeks: [], draft: entry("2026-12-21", some) }, "2027-01-02"), 1);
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
