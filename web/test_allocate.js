// Run with: node web/test_allocate.js
const assert = require("node:assert");
Object.assign(globalThis, require("./static/plan-core.js"), require("./static/routine-core.js"), require("./static/goals-core.js"), require("./static/weeks-core.js"));
Object.assign(globalThis, require("./static/actual-core.js"));
const { paintRough, carryOver, nextPlanned, carryDue, followPlan, roughNextDoc, roughSlots, roughMinutes } = require("./static/allocate-core.js");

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

// Next week starts empty; painting it leaves this week's hours alone.
r = paintRough(goals(), {}, today, 1, "a", 2, 3);
assert.deepEqual(slotsOf(r.goals, "a"), [slot(1, 540, 720)]);
assert.equal(r.next.week, "2026-12-14");
assert.deepEqual(r.next.slots.a, [slot(2, 540, 720)]);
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
const planned = { week: "2026-12-14", slots: { a: [slot(1, 540, 720)], b: [] } };
r = paintRough(two, planned, today, 1, "b", 1, 3);
assert.deepEqual(r.next.slots.a, []);
assert.deepEqual(r.next.slots.b, [slot(1, 540, 720)]);
assert.deepEqual(slotsOf(r.goals, "a"), [slot(1, 540, 720)]);
assert.deepEqual(slotsOf(r.goals, "b"), []);

// Erasing a cell gives up the hours there.
r = paintRough(goals(), { week: "2026-12-14", slots: { a: [slot(1, 540, 720)] } }, today, 1, null, 1, 3);
assert.deepEqual(r.next.slots.a, []);
assert.deepEqual(slotsOf(r.goals, "a"), [slot(1, 540, 720)]);
r = paintRough(goals(), {}, today, 0, null, 1, 3);
assert.deepEqual(slotsOf(r.goals, "a"), []);

// Carrying over is offered on Saturday and Sunday, while next week has no hours.
const empty = { week: "2026-12-14", slots: {} }, filled = { week: "2026-12-14", slots: { a: [slot(1, 0, 180)] } };
assert.equal(carryDue(empty, "2026-12-11"), false); // Friday
assert.equal(carryDue(empty, "2026-12-12"), true); // Saturday
assert.equal(carryDue(empty, "2026-12-13"), true); // Sunday
assert.equal(carryDue(filled, "2026-12-12"), false);
assert.equal(carryDue({ week: "2026-12-14", slots: { a: [] } }, "2026-12-12"), true);
assert.equal(nextPlanned(filled, today), true);

// Carrying over adds this week's hours to next week, only when asked.
let c = carryOver(goals(), {}, today);
assert.equal(c.next.week, "2026-12-14");
assert.deepEqual(c.next.slots, { a: [slot(1, 540, 720)], b: [], c: [] });
// ...again adds nothing.
assert.equal(carryOver(c.goals, c.next, today).next, c.next);
// What is already planned stays, and is not painted over.
const both = [{ id: "a", name: "A", slots: [slot(1, 540, 720)] }, { id: "b", name: "B", slots: [slot(2, 0, 180)] }];
c = carryOver(both, { week: "2026-12-14", slots: { b: [slot(1, 540, 720)] } }, today);
assert.deepEqual(c.next.slots, { a: [], b: [slot(1, 540, 720), slot(2, 0, 180)] });
assert.deepEqual(slotsOf(c.goals, "a"), [slot(1, 540, 720)]);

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

// Erasing where there is nothing changes nothing.
r = paintRough(goals(), {}, today, 1, null, 1, 3);
assert.deepEqual(r.next, {});
r = paintRough(goals(), {}, today, 1, null, 6, 0);
assert.deepEqual(r.next, {});

// Several cells of a stroke, one after another, on both weeks.
r = paintRough(goals(), {}, today, 1, "a", 3, 1);
r = paintRough(r.goals, r.next, today, 1, "a", 3, 2);
r = paintRough(r.goals, r.next, today, 0, "a", 6, 0);
assert.deepEqual(r.next.slots.a, [slot(3, 180, 540)]);
assert.deepEqual(slotsOf(r.goals, "a"), [slot(1, 540, 720), slot(6, 0, 180)]);

// What the hours add up to, and the hours of every goal.
assert.equal(roughMinutes({ slots: [slot(1, 540, 720), slot(2, 0, 60)] }), 240);
assert.equal(roughMinutes({}), 0);
assert.deepEqual(roughSlots(goals()).a, [slot(1, 540, 720)]);

// An adjusted week's own copy takes what is allocated or taken away, and keeps the rest of what was painted.
const record = { week: "2026-12-07", slots: [["a", 1, 600, 720], ["b", 2, 0, 60]], goals: {} };
const was = [{ id: "a", name: "A", colour: "red", slots: [slot(1, 540, 720)] }];
const added = followPlan(record, was, [{ ...was[0], slots: [slot(1, 540, 720), slot(3, 0, 180)] }]);
assert.deepEqual(added.slots, [["a", 1, 600, 720], ["b", 2, 0, 60], ["a", 3, 0, 180]]);
assert.deepEqual(added.goals.a, { name: "A", colour: "red" });
assert.deepEqual(followPlan(record, was, [{ ...was[0], slots: [] }]).slots, [["b", 2, 0, 60]]);
assert.equal(followPlan(record, was, was), record);

console.log("ok");
