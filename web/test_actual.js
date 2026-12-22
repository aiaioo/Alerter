// Run with: node web/test_actual.js
const assert = require("node:assert");
Object.assign(globalThis, require("./static/plan-core.js"), require("./static/routine-core.js"), require("./static/weeks-core.js"));
const a = require("./static/actual-core.js");

const goal = (id, slots, extra = {}) => ({ id, name: id.toUpperCase(), colour: "#123", met: false, inactive: false, slots, ...extra });
const goals = [goal("a", [{ day: 1, start: 540, end: 720 }]), goal("b", [{ day: 2, start: 600, end: 660 }]), goal("c", [], { inactive: true })];
const week = "2026-12-07"; // a Monday
assert.equal(mondayOf("2026-12-09"), week);
assert.equal(mondayOf(week), week);
assert.equal(mondayOf("2026-12-13"), week); // the Sunday ends the week

// The intended week: the goals as they stand for this week, the history's for earlier ones.
const entry = (id, state, slots) => ({ id, name: id, colour: "#000", state, slots });
const history = { weeks: [{ week: "2026-11-30", goals: [entry("a", "active", [[1, 480, 600]]), entry("b", "inactive", [])] },
  { week: "2026-12-07", goals: [entry("a", "active", [[1, 540, 720]])] }], draft: { week: "2026-12-14", goals: [entry("a", "active", [[3, 60, 120]])] } };
assert.deepEqual(a.intendedFor(history, goals, "2026-12-03").map(g => g.slots), [[[1, 480, 600]]]); // an earlier week than the second
assert.deepEqual(a.intendedFor(history, goals, "2026-12-09").map(g => g.slots), [[[1, 540, 720]]]);
assert.deepEqual(a.intendedFor(history, goals, "2026-12-14").map(g => g.slots), [[[3, 60, 120]]]);
assert.deepEqual(a.intendedFor(history, goals, "2026-11-01"), []); // before anything was saved
assert.deepEqual(a.intendedNow(history, goals, "2026-12-14", "2026-12-15").map(g => g.id), ["a", "b"]);
assert.deepEqual(a.intendedNow(history, goals, "2026-12-07", "2026-12-15")[0].slots, [[1, 540, 720]]);
assert.deepEqual(a.intendedFor(null, goals, week).map(g => g.id), ["a", "b"]); // no history yet

const intended = a.intendedNow(null, goals, week, "2026-12-08");
// The time spent on a goal is its hours on the actual calendar: intended where nothing is painted, painted where it is.
{
  const g = goal("a", [{ day: 1, start: 540, end: 720 }], { activity: [{ from: "2026-12-07" }] });
  const spent = (actuals, until, today, now = 1440) => a.calendarMinutes(g, null, [g], actuals, until, today, now);
  assert.equal(spent({}, "2026-12-20", "2026-12-20"), 360); // two Mondays of three hours
  assert.equal(spent({ [week]: { slots: [["a", 1, 540, 600], ["a", 3, 0, 30]] } }, "2026-12-13", "2026-12-20"), 90);
  assert.equal(spent({}, "2026-12-14", "2026-12-14", 600), 240); // today only up to now
  assert.equal(a.calendarMinutes({ ...g, met: true }, null, [{ ...g, met: true }], {}, "2026-12-07", "2026-12-08", 0), 180);
}

// Until something is painted, the week is taken to have gone as intended.
let now = a.actualOf({}, week, intended);
assert.deepEqual(now.slots, [["a", 1, 540, 720], ["b", 2, 600, 660]]);
assert.equal(now.painted, false);

// Painting cuts away what was there and joins touching stretches of the same goal.
assert.deepEqual(a.paintSlots([["a", 1, 540, 720]], "b", 1, 600, 630), [["a", 1, 540, 600], ["b", 1, 600, 630], ["a", 1, 630, 720]]);
assert.deepEqual(a.paintSlots([["a", 1, 540, 720]], "a", 1, 720, 750), [["a", 1, 540, 750]]);
assert.deepEqual(a.paintSlots([["a", 1, 540, 720]], null, 1, 500, 560), [["a", 1, 560, 720]]); // nothing: what was done is erased
assert.deepEqual(a.paintSlots([["a", 1, 540, 720]], "b", 2, 540, 570), [["a", 1, 540, 720], ["b", 2, 540, 570]]);

// A stroke is kept with the week, with the goals' names, and can be undone; each stroke is a step.
const names = { b: { name: "B", colour: "#456" }, c: { name: "C", colour: "#789" } };
let doc = a.paintWeek({}, week, intended, [["b", 1, 600, 630]], names, null, 100);
assert.deepEqual(doc[week].slots, [["a", 1, 540, 600], ["b", 1, 600, 630], ["a", 1, 630, 720], ["b", 2, 600, 660]]);
assert.equal(doc[week].goals.b.name, "B");
assert.ok(!("c" in doc[week].goals)); // not used, so not kept
assert.equal(doc[week].undo.length, 1);
doc = a.paintWeek(doc, week, intended, [[null, 2, 600, 660]], names, null, 200);
assert.equal(doc[week].undo.length, 2);
// An undo takes back the newest stroke of the weeks in view.
const other = a.paintWeek(doc, "2026-12-14", intended, [["b", 1, 0, 30]], names, null, 300);
assert.equal(a.lastPainted(other, [week, "2026-12-14"]), "2026-12-14");
assert.equal(a.lastPainted(other, [week]), week);
assert.equal(a.lastPainted(other, ["2026-12-20"]), null);
assert.equal(a.lastPainted({}, [week]), null);
assert.equal(a.paintWeek(doc, week, intended, [[null, 2, 600, 660]], names), doc); // nothing changes: nothing is kept
doc = a.undoWeek(doc, week);
assert.deepEqual(doc[week].slots.at(-1), ["b", 2, 600, 660]);
doc = a.undoWeek(doc, week);
assert.deepEqual(doc[week].slots, [["a", 1, 540, 720], ["b", 2, 600, 660]]); // as intended again
assert.equal(doc[week].undo.length, 0);
assert.equal(a.undoWeek(doc, week), doc); // no more to undo
assert.deepEqual(a.undoWeek({}, week), {});
// The actual week is its own copy: changing the goals later leaves it.
assert.deepEqual(a.actualOf(doc, week, []).slots, [["a", 1, 540, 720], ["b", 2, 600, 660]]);
// Only so many steps are kept.
let many = {};
for (let i = 0; i < 40; i++) many = a.paintWeek(many, week, intended, [[i % 2 ? "b" : null, 4, 0, 30 + i * 30]], names);
assert.equal(many[week].undo.length, 30);

assert.deepEqual(a.hoursByGoal([["a", 1, 0, 90], ["a", 2, 0, 30], ["b", 1, 90, 120]]), { a: 2, b: 0.5 });

// The wake and bed times of the week, planned and actual.
const shifts = { "2026-12-08": { wake: { by: 30, heard: "06:05", deferrals: [{ at: "05:30", by: 30 }] }, sleep: { by: 0, deferrals: [] } } };
const life = a.lifeOf({}, shifts, week);
assert.equal(life.length, 7);
assert.deepEqual(life[1], { day: 2, date: "2026-12-08", wake: { planned: "05:30", by: 30, heard: "06:05", deferrals: ["05:30"] }, sleep: { planned: "22:30", by: 0, heard: null, deferrals: [] } });
assert.equal(life[6].wake.planned, "07:00"); // a Sunday, the last day of the week, is a holiday
assert.equal(life[0].date, "2026-12-07");
assert.equal(a.lifeText(life[1]), "Up 06:05 (planned 05:30, deferred 30 min); To bed 22:30");
assert.equal(a.lifeText(life[2]), "Up 05:30; To bed 22:30");
assert.equal(a.lifeText({ wake: { planned: "05:30", by: 30, heard: null }, sleep: { planned: "22:30", by: 60, heard: "23:40" } }), "Up 06:00 (planned 05:30, deferred 30 min); To bed 23:40 (planned 22:30, deferred 60 min)");
doc = a.paintWeek({}, week, intended, [["b", 1, 0, 30]], names, life);
assert.equal(doc[week].life.length, 7);
assert.equal(a.refreshLife(doc, {}, shifts)[week].life[1].wake.heard, "06:05"); // up since it was painted
const fresh = a.refreshLife(doc, {}, shifts);
assert.equal(a.refreshLife(fresh, {}, shifts), fresh);
assert.deepEqual(a.refreshLife({}, {}, shifts), {});
// The eraser puts back what was intended; "nothing" (null) leaves the time empty.
{
  let d = a.paintWeek({}, week, intended, [["b", 1, 540, 600], [null, 1, 600, 630], [null, 2, 600, 630]], names, null, 1);
  assert.deepEqual(d[week].slots, [["b", 1, 540, 600], ["a", 1, 630, 720], ["b", 2, 630, 660]]);
  d = a.paintWeek(d, week, intended, [[a.RESTORE, 1, 540, 570], [a.RESTORE, 1, 570, 600], [a.RESTORE, 1, 600, 630], [a.RESTORE, 2, 600, 630]], names, null, 2);
  assert.deepEqual(d[week].slots, [["a", 1, 540, 720], ["b", 2, 600, 660]]); // as intended again
  assert.deepEqual(a.paintWeek({}, week, intended, [[a.RESTORE, 4, 0, 30]], names), {}); // nothing was painted, so nothing changes
}
// Wake and bed times are measured, not painted: neither the eraser, nothing nor undo touches them.
{
  let d = a.paintWeek({}, week, intended, [["b", 1, 0, 30]], names, life, 1);
  const before = JSON.stringify(d[week].life);
  d = a.paintWeek(d, week, intended, [[a.RESTORE, 1, 0, 30], [null, 2, 600, 660]], names, null, 2);
  assert.equal(JSON.stringify(d[week].life), before);
  d = a.undoWeek(a.undoWeek(d, week), week);
  assert.equal(JSON.stringify(d[week].life), before);
  assert.equal(d[week].life[1].wake.heard, "06:05");
}
// Actuals saved when weeks began on Sunday move to weeks that begin on Monday.
{
  const old = { "2026-12-06": { week: "2026-12-06", slots: [["a", 0, 60, 120], ["a", 1, 540, 600], ["b", 6, 0, 30]], goals: { a: { name: "A", colour: "#1" }, b: { name: "B", colour: "#2" } }, life: [], undo: [{ at: 1, slots: [] }] } };
  const moved = a.mondayWeeks(old);
  assert.deepEqual(Object.keys(moved).sort(), ["2026-11-30", "2026-12-07"]);
  assert.deepEqual(moved["2026-11-30"].slots, [["a", 0, 60, 120]]); // the Sunday ends the week before
  assert.deepEqual(moved["2026-12-07"].slots, [["a", 1, 540, 600], ["b", 6, 0, 30]]);
  assert.equal(moved["2026-12-07"].goals.b.name, "B");
  assert.deepEqual(moved["2026-12-07"].undo, []);
  assert.equal(a.mondayWeeks(moved), moved); // nothing more to move
  const none = {};
  assert.equal(a.mondayWeeks(none), none);
}
console.log("actual tests passed");

// Strokes made on the day itself are counted, and stay counted after an undo.
{
  const a = require("./static/actual-core.js");
  const week = "2026-12-07", at = new Date("2026-12-10T10:00:00").getTime();
  const intended = [{ id: "g", name: "AI", colour: "#000", slots: [[4, 255, 300]] }];
  let doc = a.paintWeek({}, week, intended, [["g", 4, 360, 390]], {}, [], at);
  doc = a.paintWeek(doc, week, intended, [["g", 4, 420, 450]], {}, [], at + 1000);
  doc = a.paintWeek(doc, week, intended, [["g", 3, 420, 450]], {}, [], at + 2000); // another day
  assert.deepEqual(a.sameDayEdits(doc[week]), { "2026-12-10": 2 });
  assert.deepEqual(a.sameDayEdits(a.undoWeek(doc, week)[week]), { "2026-12-10": 2 });
}

// Changes to hours on the Goals page are logged by date, and counted when made on that date.
{
  const a = require("./static/actual-core.js");
  const at = new Date("2026-12-10T09:00:00").getTime();
  const before = { g: [{ day: 4, start: 255, end: 300 }] };
  const edit = a.goalEdit(before, { g: [{ day: 4, start: 270, end: 300 }] }, "2026-12-07", at);
  assert.deepEqual(edit, { at, on: "2026-12-10", week: "2026-12-07", dates: ["2026-12-10"] });
  assert.equal(a.goalEdit(before, before, "2026-12-07", at), null);
  assert.deepEqual(a.sameDayEdits({}, [edit]), { "2026-12-10": 1 });
  assert.deepEqual(a.sameDayEdits({}, [a.goalEdit(before, { g: [] }, "2026-12-14", at)]), {});
}

// Delaying the next goal: it starts later, and what went up to its start goes on.
{
  const slots = [["a", 1, 540, 600], ["b", 1, 600, 720], ["c", 1, 780, 800], ["a", 2, 540, 600]];
  const delay = (now, s = slots, by) => a.delayNext(s, 1, now, by);
  // In goal a (9:00 to 10:00), at 9:30: b starts 30 minutes later, and a goes on.
  let d = delay(570);
  assert.deepEqual([d.goalId, d.start, d.changes], ["b", 600, [["a", 1, 600, 630]]]);
  let painted = a.paintSlots(slots, ...d.changes[0]);
  assert.deepEqual(painted.filter(s => s[1] === 1), [["a", 1, 540, 630], ["b", 1, 630, 720], ["c", 1, 780, 800]]);
  // In b, with nothing before c (13:00): nothing goes on, and c starts later; it ends where it did.
  d = delay(700);
  assert.deepEqual([d.goalId, d.changes], ["c", [[null, 1, 780, 800]]]); // c is only 20 minutes long: all of it goes
  assert.deepEqual(a.paintSlots(slots, ...d.changes[0]).filter(s => s[1] === 1), [["a", 1, 540, 600], ["b", 1, 600, 720]]);
  // Between goals, nothing to carry on: the gap is longer.
  d = delay(750, [["b", 1, 600, 720], ["c", 1, 780, 900]]);
  assert.deepEqual(d.changes, [[null, 1, 780, 810]]);
  assert.deepEqual(a.paintSlots([["b", 1, 600, 720], ["c", 1, 780, 900]], ...d.changes[0]), [["b", 1, 600, 720], ["c", 1, 810, 900]]);
  // Again, it is another 30 minutes; and nothing later that day, or another day's goal, is no delay.
  assert.equal(delay(800), null);
  assert.equal(a.delayNext(slots, 3, 0), null);
  // By the goal's own start, whatever the time: pressed at its start, or late, it is that goal that is put back.
  d = a.delayNext(slots, 1, 600, 30, 600);
  assert.deepEqual([d.goalId, d.changes], ["b", [["a", 1, 600, 630]]]);
  assert.deepEqual(a.delayNext(slots, 1, 615, 30, 600).changes, d.changes);
  assert.equal(a.delayNext(slots, 1, 615, 30, 601), null); // no goal starts then (it was moved)
  // Through paintWeek, it is one stroke that can be undone.
  const intended = [{ id: "a", name: "A", colour: "#1", slots: [[1, 540, 600]] }, { id: "b", name: "B", colour: "#2", slots: [[1, 600, 720]] }];
  const found = a.delayNext(a.actualOf({}, week, intended).slots, 1, 570);
  const after = a.paintWeek({}, week, intended, found.changes, { a: { name: "A", colour: "#1" }, b: { name: "B", colour: "#2" } }, []);
  assert.deepEqual(after[week].slots, [["a", 1, 540, 630], ["b", 1, 630, 720]]);
  assert.deepEqual(a.undoWeek(after, week)[week].slots, [["a", 1, 540, 600], ["b", 1, 600, 720]]);
}
console.log("delay tests passed");

{
  // Waking-hours cover, and goal time filled with linked content.
  const life = [{ day: 1, wake: { planned: "06:00", by: 0, heard: null }, sleep: { planned: "22:00", by: 0, heard: null } }];
  assert.equal(a.wakingCover([["g", 1, 360, 720]], life), 6 / 16);
  assert.equal(a.wakingCover([["g", 1, 0, 300]], life), 0);
  assert.equal(a.wakingCover([], []), null);
  Object.assign(globalThis, require("./static/usage-core.js"));
  const at = m => new Date(2026, 11, 7, 0, m).getTime();
  const gs = [{ id: "g", videos: ["https://youtube.com/watch?v=1"] }, { id: "h", videos: ["https://youtube.com"] }];
  const spans = [{ url: "https://www.youtube.com/watch?v=1", start: at(600), end: at(660) }, // g's video, in g's slot
    { url: "https://www.youtube.com/watch?v=2", start: at(660), end: at(690) }, // h's site, in g's slot: no
    { url: "https://www.youtube.com/watch?v=1", start: at(800), end: at(830) }]; // outside the slot
  const got = a.filledTime(week, [["g", 1, 600, 720]], gs, spans, [], at(2000));
  assert.deepEqual(got, { minutes: 60, of: 120 });
  assert.deepEqual(a.filledTime(week, [["g", 1, 600, 720]], gs, spans, [], at(660)), { minutes: 60, of: 60 }); // the slot is part gone by
}
{
  // A done task in the slot counts too, once where it overlaps content; undone, untimed and birthdays do not.
  const at = m => new Date(2026, 11, 7, 0, m).getTime();
  const gs = [{ id: "g", videos: ["https://youtube.com/watch?v=1"] }];
  const task = (title, time, done) => ({ id: title, title, repeat: "once", done, places: [{ id: title, date: week, time, length: 30, moved: {}, done: {} }] });
  const spans = [{ url: "https://youtube.com/watch?v=1", start: at(600), end: at(630) }];
  const tasks = [task("a", "10:15", true), task("b", "11:00", true), task("c", "11:30", false), task("d", null, true), task("Sam birthday", "11:30", true)];
  assert.deepEqual(a.filledTime(week, [["g", 1, 600, 720]], gs, spans, tasks, at(2000)), { minutes: 75, of: 120 }); // 10:00-10:45 and 11:00-11:30
}
console.log("share tests passed");

// Foresight: hours from the last change to a day before a stretch's middle, to that middle.
{
  const a = require("./static/actual-core.js");
  const week = "2026-12-07", at = (day, hour) => new Date(2026, 11, day, hour).getTime();
  const slots = [["g", 1, 600, 720]]; // Monday 10:00 to 12:00: the middle is 11:00
  const edit = (w, time, date) => ({ at: time, on: "", week: w, dates: [date] });
  assert.equal(a.foresight(slots, week, undefined, []), null);
  assert.equal(a.foresight(slots, week, undefined, [edit(week, at(6, 11), "2026-12-07")]), 24);
  // Carried over from the week before, and a later week's change doesn't count.
  assert.equal(a.foresight(slots, week, undefined, [edit("2026-11-30", new Date(2026, 10, 30, 11).getTime(), "2026-11-30"), edit("2026-12-14", at(6, 11), "2026-12-14")]), 168);
  // Paint after the middle records what was done; a change on the Goals page after the first paint doesn't reach the week.
  const record = { edits: [{ at: at(7, 1), on: "2026-12-07", dates: ["2026-12-07"] }, { at: at(7, 20), on: "2026-12-07", dates: ["2026-12-07"] }] };
  assert.equal(a.foresight(slots, week, record, [edit(week, at(7, 9), "2026-12-07")]), 10);
  assert.equal(a.foresight([...slots, ["g", 2, 600, 720]], week, record), 10); // nothing logged for Tuesday
}
console.log("foresight tests passed");
