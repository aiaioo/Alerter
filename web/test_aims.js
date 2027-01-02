// Run with: node web/test_aims.js
const assert = require("node:assert");
Object.assign(globalThis, require("./static/plan-core.js"));
Object.assign(globalThis, require("./static/weeks-core.js"));
Object.assign(globalThis, require("./static/routine-core.js"));
const a = require("./static/aims-core.js");

const today = "2026-12-16"; // a Wednesday
const goal = (id, more) => ({ id, name: id.toUpperCase(), slots: [], ...more });
const none = () => new Set(), all = () => new Set(["a"]);
const full = () => 0.5, bare = () => 0;
const keys = (goals, more) => a.aimsToday({ goals, today, timedOn: none, filledOn: bare, ...more }).suggestions.map(s => s.key);

assert.deepEqual(keys([]), ["new", "habits:new"]);
// An empty day, too few goals, and goals with no end date.
assert.deepEqual(keys([goal("a"), goal("b")]), ["new", "priority:2026-12-14", `day:${today}`, "due:a", "due:b", "habits:new"]);
// The first day short of half its waking hours is the one asked for, while fewer than 5 days have that much.
const dayOf = list => list.find(k => k.startsWith("day:"));
assert.equal(dayOf(keys([goal("a")], { filledOn: day => day < "2026-12-18" ? 0.5 : 0.49 })), "day:2026-12-18");
const days = n => ({ filledOn: day => day < `2026-12-${16 + n}` ? 0.5 : 0 });
assert.equal(dayOf(keys([goal("a")], days(4))), "day:2026-12-20");
assert.ok(!keys([goal("a")], days(5)).some(k => k.startsWith("day:")));
// Overlapping hours count once.
const slot = (start, end) => ({ day: 3, start, end });
assert.deepEqual(a.joinedSlots([slot(600, 720), slot(540, 660), slot(800, 830)]), [["", 3, 540, 720], ["", 3, 800, 830]]);

// Seven goals, three of them habit-forming.
const target = { amount: 1, unit: "times", per: "week" };
const six = ["a", "b", "c", "d", "e", "f", "g"].map((id, i) => goal(id, { due: "2027-01-01", ...(i < 3 && { type: "Habit-forming", target }) }));
const chosen = { weeks: { "2026-12-14": ["b", "c", "d"] } };
assert.deepEqual(keys(six, { chosen, timedOn: () => new Set(["b", "c", "d"]), filledOn: full }), []);
assert.deepEqual(keys(six, { chosen, timedOn: all, filledOn: full }), ["b", "c", "d"].map(id => `work:${id}:${today}`));
// A short day names no goal, so each priority is still asked for.
assert.deepEqual(keys(six, { chosen }), [...["b", "c", "d"].map(id => `work:${id}:${today}`), `day:${today}`]);
assert.deepEqual(keys([...six.slice(0, 6), { ...six[6], inactive: true }], { chosen, timedOn: () => new Set(["b", "c", "d"]), filledOn: full }), ["new"]);
// A short day further off than tomorrow is marked as one that can wait.
const emptyFrom = from => a.aimsToday({ goals: [goal("a")], today, timedOn: all, filledOn: day => day < from ? 0.5 : 0 }).suggestions.find(s => s.aim === "day");
assert.deepEqual([emptyFrom(today).title, emptyFrom(today).later], ["Today has goals in less than 50% of its waking hours", undefined]);
assert.equal(emptyFrom("2026-12-17").later, undefined);
assert.deepEqual([emptyFrom("2026-12-19").title, emptyFrom("2026-12-19").later], ["Saturday 19 Dec has goals in less than 50% of its waking hours", true]);
// Last week's priorities lapse, and a goal that is met is no longer one.
assert.deepEqual(a.prioritiesOn(six, { weeks: { "2026-12-07": ["a"] } }, today), []);
assert.deepEqual(a.prioritiesOn([goal("a", { met: true }), goal("b")], { weeks: { "2026-12-14": ["a", "b"] } }, today), ["b"]);
assert.equal(a.aimsToday({ goals: six, today, timedOn: all, filledOn: full }).status.dates, "6 of 6 goals have an end date");
// A goal past its end date is asked to be put off; one due today is not, nor one that is met.
const late = [goal("a", { due: "2026-12-15", dueTime: "17:00" }), goal("b", { due: today }), goal("c", { due: "2026-01-01", met: true })];
assert.deepEqual(keys(late).filter(k => k.startsWith("late:")), ["late:a:2026-12-15"]);
assert.deepEqual([a.dueIn(today, "week"), a.dueIn(today, "month"), a.dueIn("2027-01-31", "month")], ["2026-12-23", "2027-01-16", "2027-02-28"]);
assert.deepEqual(a.withDue(late[0], "2026-12-23", today).slips, [{ on: today, due: "2026-12-23", was: "2026-12-15", dueTime: "17:00", wasTime: "17:00" }]);
assert.deepEqual(a.withDue(goal("d"), "2026-12-23", today), goal("d", { due: "2026-12-23" }));
// Habit-forming goals: two of them, both priorities, and one on the calendar this week and next.
const slot1 = [{ day: 1, start: 600, end: 660 }];
const habit = (id, slots = []) => goal(id, { type: "Habit-forming", target, slots });
const asked = (now, next = now, picked = ["a", "b"]) => a.aimsToday({ goals: now, chosen: { weeks: { "2026-12-14": picked } }, today,
  timedOn: all, filledOn: full, weeks: [now, next] }).suggestions.filter(s => s.aim === "habits").map(s => s.key);
const two = [habit("a", slot1), habit("b")], unset = [habit("a"), habit("b")];
assert.deepEqual(asked(two), []);
assert.deepEqual(asked([habit("a", slot1)]), ["habits:new"]);
assert.deepEqual(asked(two, two, ["a"]), ["habits:priority:2026-12-14"]);
// A habit-forming goal chosen fourth still counts as a priority.
assert.deepEqual(asked(two, two, ["x", "y", "a", "b"]), []);
assert.deepEqual(asked(unset), ["habit:this week", "habit:next week"]);
assert.deepEqual(asked(two, unset), ["habit:next week"]);
assert.equal(a.aimsToday({ goals: two, today, timedOn: all, filledOn: full }).status.habits, "2 of 2 habit-forming goals created, 0 of 2 prioritized");
// The Task Shepherd: tasks cover half of the goals' time today, and of the priority goals' tomorrow.
const block = (start, end) => ({ day: 3, start, end });
assert.deepEqual(a.taskCover([block(600, 720), block(660, 780)], [{ start: 540, end: 630 }, { start: 600, end: 660 }]), { of: 180, covered: 60 });
const side = (minutes, slots = [block(600, 720)]) => ({ slots, tasks: minutes ? [{ start: 600, end: 600 + minutes }] : [] });
const covered = (now, next) => a.taskAims(today, { today: now, next });
assert.deepEqual(covered(side(60), side(60)).suggestions, []);
assert.deepEqual(covered(side(59), side(0)).suggestions.map(s => s.key), [`tasks:today:${today}`, "tasks:tomorrow:2026-12-17"]);
assert.equal(covered(side(59), side(0, [])).status, "Tasks cover 49% of today's goal time");
assert.deepEqual(covered(side(0, []), side(0, [])), { status: "", suggestions: [] });
// Three of the to-dos with no time are put to the user each week: the same through the week, and one gone makes room.
const todos = Array.from({ length: 8 }, (_, i) => ({ id: `t${i}`, title: `T${i}` }));
const put = (day, list = todos) => a.todoAims(day, list).map(s => s.todo);
assert.equal(put(today).length, 3);
assert.deepEqual(put("2026-12-20"), put("2026-12-14"));
assert.deepEqual(put(today, todos.filter(t => t.id !== put(today)[0])).slice(0, 2), put(today).slice(1));
assert.equal(new Set(Array.from({ length: 30 }, (_, i) => put(`2027-${String(1 + Math.floor(i / 4)).padStart(2, "0")}-${String(1 + i % 4 * 7).padStart(2, "0")}`)).flat()).size, 8);
assert.deepEqual([put(today, todos.slice(0, 2)).length, put(today, [])], [2, []]);
console.log("ok");
