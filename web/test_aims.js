// Run with: node web/test_aims.js
const assert = require("node:assert");
Object.assign(globalThis, require("./static/plan-core.js"));
Object.assign(globalThis, require("./static/weeks-core.js"));
Object.assign(globalThis, require("./static/routine-core.js"));
const a = require("./static/aims-core.js");

const today = "2026-12-16"; // a Wednesday
const goal = (id, more) => ({ id, name: id.toUpperCase(), slots: [], ...more });
const none = () => new Set(), all = () => new Set(["a"]);
const keys = (goals, more) => a.aimsToday({ goals, today, timedOn: none, ...more }).suggestions.map(s => s.key);

assert.deepEqual(keys([]), ["new"]);
// An empty day, too few goals, goals with no end date, and no priorities.
assert.deepEqual(keys([goal("a"), goal("b")]), [`day:${today}`, "new", "due:a", "due:b", "priority:2026-12-14"]);
// The first empty day of the week ahead is the one asked for.
assert.equal(keys([goal("a")], { timedOn: day => day < "2026-12-18" ? new Set(["a"]) : new Set() })[0], "day:2026-12-18");

const six = ["a", "b", "c", "d", "e", "f"].map(id => goal(id, { due: "2027-01-01" }));
const chosen = { weeks: { "2026-12-14": ["b", "c", "d"] } };
assert.deepEqual(keys(six, { chosen, timedOn: () => new Set(["b", "c", "d"]) }), []);
assert.deepEqual(keys(six, { chosen, timedOn: all }), ["b", "c", "d"].map(id => `work:${id}:${today}`));
// An empty day names no goal, so each priority is still asked for.
assert.deepEqual(keys(six, { chosen }), [`day:${today}`, ...["b", "c", "d"].map(id => `work:${id}:${today}`)]);
// An empty day further off than tomorrow is marked as one that can wait.
const emptyFrom = from => a.aimsToday({ goals: [goal("a")], today, timedOn: day => day < from ? all() : none() }).suggestions[0];
assert.deepEqual([emptyFrom(today).title, emptyFrom(today).later], ["Today has no time for any goal", undefined]);
assert.equal(emptyFrom("2026-12-17").later, undefined);
assert.deepEqual([emptyFrom("2026-12-19").title, emptyFrom("2026-12-19").later], ["Saturday 19 Dec has no time for any goal", true]);
// Last week's priorities lapse, and a goal that is met is no longer one.
assert.deepEqual(a.prioritiesOn(six, { weeks: { "2026-12-07": ["a"] } }, today), []);
assert.deepEqual(a.prioritiesOn([goal("a", { met: true }), goal("b")], { weeks: { "2026-12-14": ["a", "b"] } }, today), ["b"]);
assert.equal(a.aimsToday({ goals: six, today, timedOn: all }).status.dates, "6 of 6 goals have an end date");
// A goal past its end date is asked to be put off; one due today is not, nor one that is met.
const late = [goal("a", { due: "2026-12-15", dueTime: "17:00" }), goal("b", { due: today }), goal("c", { due: "2026-01-01", met: true })];
assert.deepEqual(keys(late).filter(k => k.startsWith("late:")), ["late:a:2026-12-15"]);
assert.deepEqual([a.dueIn(today, "week"), a.dueIn(today, "month"), a.dueIn("2027-01-31", "month")], ["2026-12-23", "2027-01-16", "2027-02-28"]);
assert.deepEqual(a.withDue(late[0], "2026-12-23", today).slips, [{ on: today, due: "2026-12-23", was: "2026-12-15", dueTime: "17:00", wasTime: "17:00" }]);
assert.deepEqual(a.withDue(goal("d"), "2026-12-23", today), goal("d", { due: "2026-12-23" }));
// Habit-forming goals: what the target asks for is on the calendar this week and next.
const slots = n => Array.from({ length: n }, (_, day) => ({ day, start: 600, end: 660 }));
const habit = (now, next, per = "week", amount = 3) => {
  const g = goal("a", { target: { amount, unit: "times", per }, slots: slots(now) });
  return a.aimsToday({ goals: [g], today, timedOn: all, weeks: [[g], [{ ...g, slots: slots(next) }]] });
};
const asked = (...args) => habit(...args).suggestions.filter(s => s.aim === "habits").map(s => s.key);
assert.deepEqual(asked(3, 3), []);
assert.deepEqual(asked(1, 0), ["habit:a:this week"]);
assert.deepEqual(asked(3, 2), ["habit:a:next week"]);
assert.deepEqual(asked(1, 0, "month", 2), []);
assert.deepEqual(asked(0, 0, "month", 2), ["habit:a:this week or next"]);
assert.equal(habit(3, 3).status.habits, "1 of 1 habit goals have their time on the calendar");
console.log("ok");
