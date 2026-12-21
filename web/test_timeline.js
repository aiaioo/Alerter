// Run with: node web/test_timeline.js
const assert = require("node:assert");
Object.assign(globalThis, require("./static/plan-core.js"));
const t = require("./static/timeline-core.js");
Object.assign(globalThis, t);

const todo = (id, extra = {}) => ({ id, title: id, repeat: "once", places: [], done: false, due: null, ...extra });
const placed = (id, date, time = null) => ({ id, title: id, repeat: "once", done: false, due: null, places: [{ id: `p${id}`, date, time, length: 60, moved: {}, done: {} }] });
const today = "2026-12-11";

assert(t.isTodo(todo("a")) && !t.isTodo(placed("b", today)) && !t.isTodo({ ...todo("c"), repeat: "daily" }));
assert(t.isCollaborative(todo("a", { people: [{ email: "x@y.z" }] })) && !t.isCollaborative(todo("a")));
// Hours make days of eight; days are used as given.
assert.equal(t.effortDays(todo("a", { hours: 8 })), 1);
assert.equal(t.effortDays(todo("a", { hours: 17 })), 3);
assert.equal(t.effortDays(todo("a", { days: 2, hours: 40 })), 2);
assert.equal(t.effortDays(todo("a")), 0);
assert.equal(t.startBy(todo("a", { due: "2026-12-20", days: 3 })), "2026-12-18");
assert.equal(t.startBy(todo("a", { due: "2026-12-20", hours: 2 })), "2026-12-20");
assert.equal(t.startBy(todo("a")), null);

// To-dos: the earliest day to start by first, those with no day last.
const order = rows => rows.map(r => r.task.id);
assert.deepEqual(order(t.timelineOf([todo("none"), todo("late", { due: "2026-12-14" }), todo("big", { due: "2026-12-15", days: 5 }), todo("past", { due: "2026-12-01" })], "todos", today)),
  ["past", "big", "late", "none"]);
// Pending events by when they next come; past ones latest first.
assert.deepEqual(order(t.timelineOf([placed("y", "2026-12-20"), placed("x", "2026-12-12", "09:00"), placed("w", "2026-12-12", "08:00")], "pending", today)), ["w", "x", "y"]);
assert(t.isPast(placed("o", "2026-12-10"), today) && !t.isPast(placed("o", today), today));
assert.deepEqual(order(t.timelineOf([placed("a", "2026-12-01"), placed("b", "2026-12-09")], "past", today)), ["b", "a"]);

// The minutes of an event on the calendar several times add up.
const twice = { ...placed("t", today, "09:00"), length: 60 };
twice.places.push({ id: "pt2", date: "2026-12-12", time: "14:00", length: 90, moved: {}, done: {} }, { id: "pt3", date: "2026-12-13", time: null, length: 60, moved: {}, done: {} });
assert.equal(t.timeAllocated(twice), 150);
assert.equal(t.withTotal(twice).length, 150);
assert.equal(t.withTotal(todo("n", { length: 45 })).length, 45);
assert.equal(t.timeAllocated({ ...twice, repeat: "daily" }), null);
assert.equal(t.minutesText(150), "2h 30m");
assert.equal(t.minutesText(45), "45m");

// The end of the day.
const all = [placed("e", today, "10:00"), todo("d", { due: today }), todo("later", { due: "2026-12-12" }), { ...placed("done", today), done: true }, placed("old", "2026-12-01")];
const evening = 20 * 60 + 30, since = "2026-12-10 20:30";
assert.deepEqual(t.dueOn(all, since, `${today} 20:30`, evening).map(e => [e.task.id, e.kind]), [["e", "event"], ["d", "todo"]]);
// What has no time waits for the evening; an event is over when it ends.
assert.deepEqual(t.dueOn(all, since, `${today} 11:00`, evening).map(e => e.task.id), ["e"]);
assert.deepEqual(t.dueOn(all, since, `${today} 10:59`, evening), []);
const late = [placed("late", today, "21:30"), todo("night", { due: today, dueTime: "23:00" })];
assert.deepEqual(t.dueOn(late, since, `${today} 22:29`, evening), []);
assert.deepEqual(t.dueOn(late, since, `${today} 22:30`, evening).map(e => e.task.id), ["late"]);
assert.deepEqual(t.dueOn(late, since, `${today} 23:00`, evening).map(e => e.task.id), ["late", "night"]);
const [event, item] = t.dueOn(all, since, `${today} 20:30`, evening);
assert.equal(t.deferred(event.task, event, "2026-12-12").places[0].date, "2026-12-12");
assert.equal(t.deferred(event.task, event, "2026-12-12").places[0].time, "10:00");
assert.equal(t.deferred(item.task, item, "2026-12-12").due, "2026-12-12");
console.log("timeline tests passed");
