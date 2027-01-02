// Run with: node web/test_weeks.js
const assert = require("node:assert");
Object.assign(globalThis, require("./static/plan-core.js"));
const w = require("./static/weeks-core.js");

const goals = [{ id: "a", name: "A", slots: [{ day: 1, start: 540, end: 720 }] }, { id: "b", name: "B", slots: [{ day: 2, start: 60, end: 120 }] }];
const today = "2026-12-10"; // a Thursday; the week began on Monday 2026-12-07
assert.equal(w.mondayOf(today), "2026-12-07");
assert.equal(w.mondayOf("2026-12-07"), "2026-12-07");
assert.equal(w.mondayOf("2026-12-13"), "2026-12-07"); // a Sunday ends its week
assert.equal(w.mondayOf("2026-12-14"), "2026-12-14");
assert.equal(w.nextMondayOf(today), "2026-12-14");

// Next week is empty until planned. Without a document, this week keeps its hours and one is made.
assert.equal(w.goalsFor(goals, {}, today, today), goals);
assert.deepEqual(w.goalsFor(goals, {}, "2026-12-14", today).map(g => g.slots), [[], []]);
assert.deepEqual(w.goalsFor(goals, null, "2026-12-14", today).map(g => g.slots), [[], []]);
assert.deepEqual(w.rolledOver(goals, {}, today), { goals, next: { week: "2026-12-14", slots: {} } });
assert.equal(w.rolledOver([], {}, today), null);

// A planned week: its week sees it, this week does not, and the weeks after are empty.
const next = { week: "2026-12-14", slots: { a: [{ day: 3, start: 600, end: 660 }] } };
assert.equal(w.hasNextWeek(next), true);
assert.deepEqual(w.goalsFor(goals, next, "2026-12-15", today).map(g => g.slots), [[{ day: 3, start: 600, end: 660 }], []]);
assert.equal(w.goalsFor(goals, next, today, today), goals);
assert.deepEqual(w.goalsFor(goals, next, "2026-12-21", today).map(g => g.slots), [[], []]);
assert.deepEqual(w.goalsFor(goals, next, "2026-12-20", today).map(g => g.slots.length), [1, 0]); // the Sunday ends next week
assert.equal(w.rolledOver(goals, next, today), null);
assert.equal(goals[0].slots[0].day, 1); // untouched

// When its week begins it becomes this week's, and the next is empty.
const rolled = w.rolledOver(goals, next, "2026-12-14");
assert.deepEqual(rolled.goals.map(g => g.slots.length), [1, 0]);
assert.equal(rolled.goals[0].slots[0].day, 3);
assert.deepEqual(rolled.next, { week: "2026-12-21", slots: {} });
assert.equal(w.rolledOver(goals, next, "2026-12-17").goals[0].slots[0].day, 3); // a visit after some days
// A week that was not planned begins empty.
assert.deepEqual(w.rolledOver(rolled.goals, rolled.next, "2026-12-21").goals.map(g => g.slots), [[], []]);
assert.deepEqual(w.rolledOver(goals, next, "2027-01-20").goals.map(g => g.slots), [[], []]); // after a long time away
assert.deepEqual(w.goalsFor(goals, next, "2026-12-15", "2026-12-14").map(g => g.slots.length), [1, 0]); // seen as this week's already
assert.deepEqual(w.goalsFor(goals, next, "2026-12-28", "2026-12-14").map(g => g.slots), [[], []]); // nothing follows it

// A next-week document made from the goals' hours is a copy.
const made = w.nextWeekOf(goals, today);
assert.equal(made.week, "2026-12-14");
assert.deepEqual(made.slots, { a: [{ day: 1, start: 540, end: 720 }], b: [{ day: 2, start: 60, end: 120 }] });
made.slots.a[0].day = 5;
assert.equal(goals[0].slots[0].day, 1);
// Priorities are by the week, and are not carried over.
const first = w.withPriority(undefined, "2026-12-14", "a", true);
assert.deepEqual(w.prioritiesOf(first, "2026-12-14"), ["a"]);
assert.deepEqual(w.prioritiesOf(first, "2026-12-21"), []);
assert.equal(w.withPriority(first, "2026-12-14", "a", true), first);
assert.equal(w.withPriority(first, "2026-12-14", "b", false), first);
assert.deepEqual(w.withPriority(first, "2026-12-14", "a", false).weeks["2026-12-14"], []);
// How far back priorities go: to the earliest week gone by that has any.
assert.equal(w.weeksOfPriorities(undefined, today), 0);
assert.equal(w.weeksOfPriorities({ weeks: { "2026-12-07": ["a"], "2026-12-14": ["b"] } }, today), 0);
assert.equal(w.weeksOfPriorities({ weeks: { "2026-11-16": [], "2026-11-23": ["a"], "2026-11-30": ["b"] } }, today), 2);

// Past priorities: those of any earlier week, each once, and none of the week itself or later.
const history = { weeks: { "2026-11-23": ["a", "b"], "2026-12-07": ["b", "c"], "2026-12-14": ["d"], "2026-12-21": ["e"] } };
assert.deepEqual(w.pastPriorities(history, "2026-12-14").sort(), ["a", "b", "c"]);
assert.deepEqual(w.pastPriorities(undefined, "2026-12-14"), []);

console.log("weeks tests passed");
