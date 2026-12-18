// Run with: node web/test_brainstorm.js
const assert = require("node:assert");
Object.assign(globalThis, require("./static/plan-core.js"), require("./static/goals-core.js"), require("./static/weeks-core.js"));
const { paintRough, roughNextDoc, roughSlots, roughMinutes } = require("./static/brainstorm-core.js");

const today = "2026-12-10"; // a Thursday; this week began on Monday 2026-12-07 and next week begins on 2026-12-14
const slot = (day, start, end) => ({ day, start, end });
const goals = () => [
  { id: "a", name: "A", slots: [slot(1, 540, 720)] },
  { id: "b", name: "B", inactive: true, slots: [] },
  { id: "c", name: "C", met: true, slots: [] },
];
const slotsOf = (list, id) => list.find(g => g.id === id).slots;

// This week: painted into the goals' own hours, and next week is left alone.
let r = paintRough(goals(), {}, today, 0, "a", 2, 3);
assert.deepEqual(slotsOf(r.goals, "a"), [slot(1, 540, 720), slot(2, 540, 720)]);
assert.deepEqual(r.next, {});

// Next week with no calendar of its own: a copy of this week's, painted over, becomes its own; this week keeps its hours.
r = paintRough(goals(), {}, today, 1, "a", 2, 3);
assert.deepEqual(slotsOf(r.goals, "a"), [slot(1, 540, 720)]);
assert.equal(r.next.week, "2026-12-14");
assert.deepEqual(r.next.slots.a, [slot(1, 540, 720), slot(2, 540, 720)]);
assert.equal(roughNextDoc(r.next, today), r.next);
// ...and the goals as they stand in each week agree.
assert.deepEqual(slotsOf(goalsFor(r.goals, r.next, "2026-12-15", today), "a"), r.next.slots.a);
assert.deepEqual(slotsOf(goalsFor(r.goals, r.next, today, today), "a"), [slot(1, 540, 720)]);

// Painting where next week already has a calendar of its own changes only that.
const own = { week: "2026-12-14", slots: { a: [slot(4, 0, 180)], b: [], c: [] } };
r = paintRough(goals(), own, today, 1, "a", 5, 7);
assert.deepEqual(r.next.slots.a, [slot(4, 0, 180), slot(5, 1260, 1440)]);
assert.deepEqual(slotsOf(r.goals, "a"), [slot(1, 540, 720)]);

// Painting a cell another goal has takes it from that goal, in that week only.
const two = [{ id: "a", name: "A", slots: [slot(1, 540, 720)] }, { id: "b", name: "B", slots: [] }];
r = paintRough(two, {}, today, 1, "b", 1, 3);
assert.deepEqual(r.next.slots.a, []);
assert.deepEqual(r.next.slots.b, [slot(1, 540, 720)]);
assert.deepEqual(slotsOf(r.goals, "a"), [slot(1, 540, 720)]);
assert.deepEqual(slotsOf(r.goals, "b"), []);

// Erasing a cell gives up the hours there.
r = paintRough(goals(), {}, today, 1, null, 1, 3);
assert.deepEqual(r.next.slots.a, []);
assert.deepEqual(slotsOf(r.goals, "a"), [slot(1, 540, 720)]);
r = paintRough(goals(), {}, today, 0, null, 1, 3);
assert.deepEqual(slotsOf(r.goals, "a"), []);

// An inactive goal that is painted becomes active, in both weeks, whichever week was painted.
r = paintRough(goals(), {}, today, 0, "b", 3, 0);
assert.equal(r.goals.find(g => g.id === "b").inactive, false);
r = paintRough(goals(), {}, today, 1, "b", 3, 0);
assert.equal(r.goals.find(g => g.id === "b").inactive, false);
assert.deepEqual(r.next.slots.b, [slot(3, 0, 180)]);
assert.deepEqual(slotsOf(r.goals, "b"), []);

// A goal that is met, or that is not there, takes no paint.
const before = goals();
r = paintRough(before, {}, today, 1, "c", 1, 0);
assert.equal(r.goals, before);
assert.deepEqual(r.next, {});
assert.equal(paintRough(before, {}, today, 0, "nobody", 1, 0).goals, before);

// Painting what is already there changes nothing, so next week stays a copy of this one.
r = paintRough(goals(), {}, today, 1, "a", 1, 3);
assert.deepEqual(r.next, {});
r = paintRough(goals(), {}, today, 1, null, 6, 0);
assert.deepEqual(r.next, {});

// Several cells of a stroke, one after another, on both weeks.
r = paintRough(goals(), {}, today, 1, "a", 3, 1);
r = paintRough(r.goals, r.next, today, 1, "a", 3, 2);
r = paintRough(r.goals, r.next, today, 0, "a", 6, 0);
assert.deepEqual(r.next.slots.a, [slot(1, 540, 720), slot(3, 180, 540)]);
assert.deepEqual(slotsOf(r.goals, "a"), [slot(1, 540, 720), slot(6, 0, 180)]);

// What the hours add up to, and the hours of every goal.
assert.equal(roughMinutes({ slots: [slot(1, 540, 720), slot(2, 0, 60)] }), 240);
assert.equal(roughMinutes({}), 0);
assert.deepEqual(roughSlots(goals()).a, [slot(1, 540, 720)]);

console.log("ok");
