// Run with: node web/test_weekplan.js
const assert = require("node:assert");
Object.assign(globalThis, require("./static/plan-core.js"));
Object.assign(globalThis, require("./static/weeks-core.js"));
Object.assign(globalThis, require("./static/routine-core.js"));
Object.assign(globalThis, require("./static/aims-core.js"));
const w = require("./static/weekplan-core.js");

const monday = "2026-12-14", saturday = "2026-12-19", sunday = "2026-12-20";
const goal = (id, slots = []) => ({ id, name: id.toUpperCase(), slots });
const slot = { day: 2, start: 600, end: 660 }; // Tuesday 10:00 to 11:00
const chosen = { weeks: { [monday]: ["a", "b", "c"] } };
const task = (more, date = "2026-12-15", time = "10:30") =>
  addPlace({ id: `${more.goal}-${date}-${time}`, repeat: "once", length: 30, done: false, places: [], ...more }, date, time, () => `${date} ${time}`);
const plan = (goals, more) => w.weekPlan({ goals, chosen, tasks: [], monday, today: "2026-12-16", ...more });
const three = [goal("a", [slot]), goal("b", [slot]), goal("c", [slot])];

// Each step waits for the one before it.
assert.equal(plan([goal("a")], { chosen: {} }).step, "goals");
assert.equal(plan(three, { chosen: {} }).step, "priorities");
assert.equal(plan(three, { chosen: { weeks: { [monday]: ["a"] } } }).step, "priorities");
const bare = plan([goal("a", [slot]), goal("b"), goal("c")]);
assert.deepEqual([bare.step, bare.missing.map(g => g.id)], ["hours", ["b", "c"]]);
// Three priorities with hours are enough, however many there are, and tasks are asked for those alone.
const four = plan([...three, goal("d")], { chosen: { weeks: { [monday]: ["a", "b", "c", "d"] } } });
assert.deepEqual([four.step, four.missing.map(g => g.id)], ["tasks", ["a", "b", "c"]]);
const two = plan([goal("a", [slot]), goal("b", [slot]), goal("c"), goal("d")], { chosen: { weeks: { [monday]: ["a", "b", "c", "d"] } } });
assert.equal(w.stepText(two, "this week"), "This step needs 3 priority goals with time on the calendar this week, and 2 have it. Give time to 1 more of: C, D");
assert.equal(w.stepText(plan([goal("a"), goal("b"), goal("c")]), "next week"), "This step needs 3 priority goals with time on the calendar next week, and none has it. Give time to A, B, C");
assert.equal(plan(three).step, "tasks");
// A task over a goal's hours, or for the goal at any time that week, is its task.
assert.equal(plan(three, { tasks: [task({})] }).step, null);
assert.deepEqual(plan(three, { tasks: [task({ goal: "a" }, "2026-12-17", "15:00")] }).missing.map(g => g.id), ["b", "c"]);
// The time set aside for planning is no goal's task.
assert.equal(plan(three, { tasks: [task({ suggestion: w.PLAN_KEY })] }).step, "tasks");
assert.equal(w.stepText(plan(three, { chosen: {} }), "this week"), "Choose 3 priority goals for this week");

// This week is planned until Sunday at 18:00, then the next.
assert.equal(w.planningMonday([], saturday, 1200), monday);
assert.equal(w.planningMonday([], sunday, 1079), monday);
assert.equal(w.planningMonday([], sunday, 1080), "2026-12-21");
// A planning event moved to Saturday moves the turn with it; one early in the week is for that week.
const session = (date, time) => [task({ repeat: "weekly", suggestion: w.PLAN_KEY }, date, time)];
assert.equal(w.planningMonday(session("2026-12-12", "09:00"), saturday, 600), "2026-12-21");
assert.equal(w.planningMonday(session("2026-12-07", "19:00"), sunday, 1200), monday);
assert.deepEqual(w.firstSession(saturday, 600), { date: sunday, time: "18:00" });
assert.deepEqual(w.firstSession(sunday, 1100), { date: "2026-12-27", time: "18:00" });
// Time-critical goals that are not priorities: at risk first, then the soonest.
const dated = (id, due, more) => ({ ...goal(id), due, ...more });
const some = [goal("a"), dated("d", "2026-12-22"), dated("e", "2026-12-10"), dated("f", "2027-03-01"), dated("g", "2027-01-30"), dated("h", "2026-12-17", { met: true })];
const critical = plan(some, { atRisk: new Set(["g"]) }).critical;
assert.deepEqual(critical.map(g => g.id), ["g", "e", "d"]);
assert.deepEqual(critical.map(g => w.criticalText(g, "2026-12-16", new Set(["g"]))), ["at risk of missing its end date", "past its end date", "due in 6 days"]);
assert.deepEqual(plan([dated("a", "2026-12-17")]).critical, []);
// Habit-forming goals: continue one that had time before and has none now; by the month, none so far that month.
const h = { id: "h", name: "H" };
const nudge = (weeks, monthly = false, habits = [h]) => w.habitNudges({ habits, monday: "2026-12-14", back: 4,
  monthly: () => monthly, slotsIn: (id, week) => weeks.includes(week) ? [slot] : [] }).map(n => [n.kind, n.week]);
assert.deepEqual(nudge([], false, []), [["create", undefined]]);
assert.deepEqual(nudge([]), [["none", undefined]]);
assert.deepEqual(nudge(["2026-12-14"]), []);
assert.deepEqual(nudge(["2026-11-30", "2026-11-23"]), [["repeat", "2026-11-30"]]);
assert.deepEqual(nudge(["2026-12-07"], true), []);
assert.deepEqual(nudge(["2026-11-30"], true), [["repeat", "2026-11-30"]]);
console.log("ok");
