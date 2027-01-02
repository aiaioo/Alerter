// Run with: node web/test_plan.js
const assert = require("node:assert");
const p = require("./static/plan-core.js");

let ids = 0;
const newId = () => `p${++ids}`;
const task = (repeat, date, time = "09:00") => {
  const bare = { id: newId(), repeat, length: 30, done: false, places: [] };
  return date ? p.addPlace(bare, date, time, newId) : bare;
};
const on = (t, key) => p.occurrences(t, key).length;

assert.equal(p.addDays("2026-12-31", 1), "2027-01-01");
assert.equal(p.addMonths("2027-01-31", 1), "2027-02-28");

assert.equal(on(task("once", "2026-12-07"), "2026-12-07"), 1);
assert.equal(on(task("once", "2026-12-07"), "2026-12-08"), 0);
assert.equal(on(task("once", null), "2026-12-07"), 0);
assert.equal(on(task("daily", "2026-12-07"), "2026-12-06"), 0);
assert.equal(on(task("daily", "2026-12-07"), "2027-03-01"), 1);

// One to-do can be in many places, but not twice in the same one.
const report = p.addPlace(task("once", "2026-12-07"), "2026-12-09", "14:00", newId);
assert.deepEqual(["07", "08", "09"].map(d => on(report, `2026-12-${d}`)), [1, 0, 1]);
assert.equal(p.addPlace(report, "2026-12-09", "14:00", newId).places.length, 2);
const ticked = p.withDone(report, report.places[0].id, "2026-12-07", true);
assert.equal(p.occurrences(ticked, "2026-12-09")[0].done, true);
// A one-time task done keeps the day it was done, for the Goal Shepherd; taking the tick back forgets it.
const today = p.keyOf(new Date());
assert.deepEqual([ticked.done, ticked.doneOn], [true, today]);
assert.equal(p.withDone({ ...ticked, doneOn: "2026-12-01" }, null, null, true).doneOn, "2026-12-01");
const unticked = p.withDone(ticked, null, null, false);
assert.deepEqual([unticked.done, "doneOn" in unticked], [false, false]);

// The goals an event can go under: the active ones, and the one it is under now, whatever its state.
const gs = [{ id: "a", name: "A" }, { id: "b", name: "B", met: true }, { id: "c", name: "C", inactive: true }];
assert.deepEqual(p.goalChoices(gs, {}).map(o => o.value), ["", "a"]);
assert.deepEqual(p.goalChoices(gs, { goal: "b" }).map(o => o.value), ["", "a", "b"]);
assert.deepEqual(p.goalChoices(gs, { goal: "zz" }).map(o => [o.value, o.label]).pop(), ["zz", "A goal that is gone"]);

const gym = task("twice", "2026-12-07");
assert.equal(gym.places.length, 2);
assert.deepEqual(["07", "08", "10", "14"].map(d => on(gym, `2026-12-${d}`)), [1, 0, 1, 1]);

// 7 December 2026 is a Monday.
const week = t => [7, 8, 9, 10, 11, 12, 13].map(d => on(t, `2026-12-${String(d).padStart(2, "0")}`)).join("");
assert.equal(week(task("thrice", "2026-12-07")), "1010100");
assert.equal(week(task("four", "2026-12-07")), "1101100");
assert.equal(week(task("five", "2026-12-07")), "1111100");
assert.equal(week(task("six", "2026-12-07")), "1111110");
assert.equal(week(task("weekdays", "2026-12-07")), "1111100");
assert.equal(week(task("weekends", "2026-12-07")), "0000011");

const weekend = task("weekends", "2026-12-08");
assert.equal(weekend.places[0].date, "2026-12-12");
assert.equal(p.nextOccurrence(weekend, "2026-12-08").date, "2026-12-12");
assert.equal(p.nextOccurrence(task("once", "2026-12-01"), "2026-12-08").date, "2026-12-01");
assert.equal(p.nextOccurrence(task("once", "2029-05-01"), "2026-12-08").date, "2029-05-01");
assert.equal(p.nextOccurrence(task("once", null), "2026-12-08"), null);

// "Show next" visits every place of a one-time task in turn, then starts again.
let shown = null;
const visited = [0, 1, 2].map(() => (shown = p.showAfter(report, "2026-12-08", shown)).date);
assert.deepEqual(visited, ["2026-12-09", "2026-12-07", "2026-12-09"]);
// For a repeat it keeps going forward.
shown = null;
assert.deepEqual([0, 1, 2].map(() => (shown = p.showAfter(weekend, "2026-12-08", shown)).date),
  ["2026-12-12", "2026-12-13", "2026-12-19"]);

const rent = task("monthly", "2027-01-31");
assert.equal(on(rent, "2027-02-28"), 1);
assert.equal(on(rent, "2027-03-31"), 1);
assert.equal(on(rent, "2027-03-28"), 0);
assert.equal(on(task("quarterly", "2026-12-07"), "2027-03-07"), 1);
assert.equal(on(task("quarterly", "2026-12-07"), "2027-01-07"), 0);
assert.equal(on(task("yearly", "2028-02-29"), "2029-02-28"), 1);

// Moving one occurrence leaves the rest, and ticking it follows it.
const second = gym.places[1].id;
const moved = p.moveOne(p.withDone(gym, second, "2026-12-10", true), second, "2026-12-10", "2026-12-11", "18:00");
assert.equal(on(moved, "2026-12-10"), 0);
assert.equal(p.occurrences(moved, "2026-12-11")[0].done, true);
assert.equal(on(moved, "2026-12-17"), 1);

// Moving a series leaves the task's other series alone.
const shifted = p.movePlace(gym, second, "2026-12-11", "07:00");
assert.deepEqual(["10", "11", "14", "18"].map(d => on(shifted, `2026-12-${d}`)), [0, 1, 1, 1]);

// A resized occurrence keeps its length when it is moved again.
const longer = p.moveOne(gym, second, "2026-12-10", "2026-12-10", "09:00", 90);
assert.equal(p.occurrences(p.moveOne(longer, second, "2026-12-10", "2026-12-11", "10:00"), "2026-12-11")[0].length, 90);
assert.equal(p.occurrences(longer, "2026-12-17")[0].length, 30);

assert.equal(p.isMissed(task("once", "2026-12-01"), "2026-12-07"), true);
assert.equal(p.isMissed(report, "2026-12-08"), false);
assert.equal(p.isMissed(task("daily", "2026-12-01"), "2026-12-07"), false);
const due = { ...task("once", null), due: "2026-12-07", dueTime: null };
assert.equal(p.isOverdue(due, "2026-12-07", 1000), false);
assert.equal(p.isOverdue(due, "2026-12-08", 0), true);
assert.equal(p.isOverdue({ ...due, dueTime: "10:00" }, "2026-12-07", 601), true);

// Plans saved with one day and time carry over, with their moves and ticks.
const old = p.upgrade({ id: "g", title: "Gym", repeat: "twice", date: "2026-12-07", time: "08:00", days: [1, 4], length: 30,
  done: { "2026-12-10": true }, moved: { "2026-12-14": { date: "2026-12-15", time: "09:00" } } }, newId);
assert.deepEqual(old.places.map(x => x.date), ["2026-12-07", "2026-12-10"]);
assert.equal(p.occurrences(old, "2026-12-10")[0].done, true);
assert.deepEqual(["14", "15"].map(d => on(old, `2026-12-${d}`)), [0, 1]);
const oldOnce = p.upgrade({ repeat: "once", date: "2026-12-07", time: null, length: 30, done: { "2026-12-07": true } }, newId);
assert.equal(oldOnce.done, true);
assert.equal(on(oldOnce, "2026-12-07"), 1);
assert.deepEqual(p.upgrade({ repeat: "once", date: null, time: null, length: 30 }, newId).places, []);

const found = p.nowAndNext([task("daily", "2026-12-01"), task("once", "2026-12-07", "11:00")], "2026-12-07", 555);
assert.equal(found.now.time, "09:00");
assert.equal(found.next.time, "11:00");

// Dragging an edge snaps to quarter hours and never inverts the block.
assert.deepEqual(p.resize(540, 60, "bottom", 587), { start: 540, length: 45 });
assert.deepEqual(p.resize(540, 60, "bottom", 100), { start: 540, length: 15 });
assert.deepEqual(p.resize(540, 60, "top", 570), { start: 570, length: 30 });
assert.deepEqual(p.resize(540, 60, "top", 900), { start: 585, length: 15 });
assert.deepEqual(p.resize(1380, 30, "bottom", 1500), { start: 1380, length: 60 });

assert.equal(p.windowFor(180, 14 * 60 + 20), 14 * 60);
assert.equal(p.windowFor(180, 23 * 60), 21 * 60);
assert.equal(p.windowFor(360, 14 * 60), 12 * 60);
assert.deepEqual(p.stepWindow(360, 1080, 1), { start: 0, days: 1 });
assert.deepEqual(p.stepWindow(180, 0, -1), { start: 1260, days: -1 });
assert.deepEqual(p.stepWindow(180, 1200, 1), { start: 1260, days: 0 });

// The first free time near another: the same time if it is free, else the nearest within two hours, else the next day.
const days = ["2027-01-04", "2027-01-05"];
const free = (busy, from = 420, to = 1320) => p.freeNear(days, "10:00", 60, date => ({ from, to, busy: busy[date] || [] }));
assert.deepEqual(free({}), { date: "2027-01-04", time: "10:00" });
assert.deepEqual(free({ "2027-01-04": [[600, 660]] }), { date: "2027-01-04", time: "09:00" });
assert.deepEqual(free({ "2027-01-04": [[540, 630]] }), { date: "2027-01-04", time: "10:30" });
assert.deepEqual(free({ "2027-01-04": [[420, 780]] }), { date: "2027-01-05", time: "10:00" }); // free only from 13:00
assert.deepEqual(free({}, 690), { date: "2027-01-04", time: "11:30" }); // not before waking
assert.equal(free({}, 420, 500), null); // nothing within two hours ends by bed time

console.log("plan tests passed");

{
// Events copied from Google Calendar.
const gev = (title, date, time = "10:00", length = 30) => ({ title, date, time, length });
let got = p.importEvents([], { "a@2026-12-09": gev("Dentist", "2026-12-09"), old: gev("Past", "2026-12-01"), day: gev("Birthday", "2026-12-10", "", 60) }, [], newId, "2026-12-07");
assert.equal(got.count, 2);
assert.equal(got.tasks.length, 2);
assert.equal(on(got.tasks[0], "2026-12-09"), 1);
assert.equal(got.tasks[1].places[0].time, null);
// Who, where and how come from Google's details; ones filled in here are kept.
{
  const det = { location: "", description: "", links: ["https://us02web.zoom.us/j/1"], guests: [{ name: "A B", email: "a@x.com" }, { name: "", email: "c@x.com" }] };
  const m = p.importEvents([], { "m@2026-12-11": { ...gev("Call", "2026-12-11"), details: det } }, [], newId, "2026-12-07").tasks[0];
  assert.equal(m.how, "Zoom");
  assert.equal(m.link, "https://us02web.zoom.us/j/1");
  assert.deepEqual(m.people, [{ name: "A B", email: "a@x.com" }, { name: "", email: "c@x.com" }]);
  const mine = { ...m, how: "Phone", people: [] };
  assert.equal(p.fillMeeting(mine, det).how, "Phone");
  assert.equal(p.fillMeeting(m, det), m);
}
// Google lists an event twice, the fuller copy second: the task takes its details, and
// a stray link and "*" names are tidied.
{
  const poor = { description: "d", location: "", links: [], guests: [] };
  const rich = { description: "d", location: "", links: ["https://meet.google.com/abc-defg-hij"], guests: [{ name: "a@x.com *Organiser", email: "a@x.com" }] };
  const first = p.importEvents([], { "a@2026-12-11": { ...gev("Chat", "2026-12-11"), details: poor } }, [], newId, "2026-12-07");
  const stale = { ...first.tasks[0], link: "https://meet.google.com/calendarsettings", how: "Google Meet" };
  const both = { "a@2026-12-11": { ...gev("Chat", "2026-12-11"), details: poor }, "b@2026-12-11": { ...gev("Chat", "2026-12-11"), details: rich } };
  const merged = p.importEvents([stale], both, first.imported, newId, "2026-12-07").tasks;
  assert.equal(merged.length, 1);
  assert.equal(merged[0].link, "https://meet.google.com/abc-defg-hij");
  assert.equal(merged[0].how, "Google Meet");
  assert.deepEqual(merged[0].people, [{ name: "", email: "a@x.com" }]);
  // The copy the details came from changing its description updates the task.
  const edited2 = { ...both, "b@2026-12-11": { ...both["b@2026-12-11"], details: { ...rich, description: "d\nnew" } } };
  assert.equal(p.importEvents(merged, edited2, first.imported, newId, "2026-12-07").tasks[0].details.description, "d\nnew");
  const again = p.importEvents(merged, both, first.imported, newId, "2026-12-07").tasks;
  assert.equal(again, merged);
  const old = { ...first.tasks[0], people: [{ name: "a@x.com *", email: "a@x.com" }] };
  assert.deepEqual(p.fillMeeting(old, null).people, [{ name: "", email: "a@x.com" }]);
}
// Birthdays, anniversaries and festivals are told apart from events.
{
  const k = (title, extra = {}) => p.kindOf({ title, ...extra });
  assert.equal(k("Sreeram's birthday"), "birthday");
  assert.equal(k("Idris Champion's Birthday"), "birthday");
  assert.equal(k("Wedding anniversary"), "anniversary");
  assert.equal(k("Dentist"), "");
  assert.equal(k("Hazarat Ali's Day", { details: { description: "ObservanceTo hide observances" } }), "festival");
  assert.equal(k("Pay fee", { details: { description: "Public holiday" } }), "festival");
  assert.equal(k("Christmas", { gcal: "k" }), "festival");
  const allDay = [{ date: "2026-12-10", time: null }];
  assert.equal(k("Shivaji Jayanti", { places: allDay }), "festival");
  assert.equal(k("Ambedkar Jayanthi", { places: allDay }), "festival");
  assert.equal(k("Gandhi jayanti observed", { places: allDay }), "festival");
  assert.equal(k("Jayanti call", { places: [{ date: "2026-12-10", time: "10:00" }] }), ""); // timed: an ordinary event
  assert.equal(k("Jayanti", { places: [] }), ""); // not on the calendar: nothing to say it is all-day
  for (const title of ["Ram Navami", "Ganesh Chaturthi", "Chhat Puja", "Chhath Puja", "Chhath", "Lakshmi Puja", "Vishwakarma Puja", "Anant Chaturdashi", "Naraka Chaturdasi", "Vaikunta Ekadasi", "Karthigai Pournami", "Maha Dasami", "Maha Saptami", "Guru Tegh Bahadur's Martyrdom Day", "Bhai Duj", "Bhai Dooj", "Milad un-Nabi", "Eid-e-Milad", "Milad-un-Nabi"])
    assert.equal(k(title, { gcal: "k" }), "festival", title);
  assert.equal(k("Navami call"), "");
  assert.equal(k("Call Pooja", { gcal: "k" }), ""); // a name, not a festival // only a copied event is told by its name
  assert.equal(k("Plan new year goals"), ""); // only a copied event is told by its name
  assert.equal(k("Birthday party planning", { kind: "" }), ""); // set by hand
  assert.equal(k("Dentist", { kind: "anniversary" }), "anniversary");
  assert.equal(k("Dentist", { kind: "nonsense" }), "");
}
// The permanent list of birthdays and anniversaries.
{
  assert.equal(p.occasionName("Sreeram's birthday"), "Sreeram");
  assert.equal(p.occasionName("Idris Champion's Birthday"), "Idris Champion");
  assert.equal(p.occasionName("Pat (from the course) - birthday"), "Pat (from the course)");
  assert.equal(p.occasionName("Sam and Alex anniversary"), "Sam and Alex");
  assert.equal(p.occasionName("Birthday"), "Birthday");
  assert.equal(p.occasionName("Uncle Sam passed away"), "Uncle Sam");
  assert.equal(p.occasionName("Aunt Mary's death anniversary"), "Aunt Mary");
  assert.deepEqual(p.occasionOf("Uncle Sam passed away", "2026-12-20"), { id: "death|uncle sam|12-20", kind: "anniversary", what: "death", name: "Uncle Sam", month: 12, day: 20 });
  assert.equal(p.kindOf({ title: "Grandpa's punyatithi" }), "anniversary");
  assert.equal(p.kindOf({ title: "Wedding anniversary" }), "anniversary");
  assert.equal(p.occasionOf("Wedding anniversary", "2026-12-20").what, undefined);
  const o = p.occasionOf("Sreeram's birthday", "2026-12-11");
  assert.deepEqual(o, { id: "birthday|sreeram|12-11", kind: "birthday", name: "Sreeram", month: 12, day: 11 });
  assert.equal(p.occasionOf("Dentist", "2026-12-11"), null);
  assert.equal(p.occasionOf("Christmas", "2026-12-25"), null); // a festival is not one of these
  const found = [{ title: "Sreeram's birthday", date: "2026-12-11" }, { title: "Sreeram's birthday", date: "2027-12-11" }, { title: "Dentist", date: "2026-12-12" }];
  const list = p.rememberOccasions([], found, [], 5);
  assert.equal(list.length, 1); // the same one each year is kept once
  assert.equal(list[0].source, "google");
  assert.equal(p.rememberOccasions(list, found), list); // nothing new: the same list
  assert.equal(p.rememberOccasions([], found, [o.id]).length, 0); // one deleted stays deleted
  assert.equal(p.nextOccasionDay({ month: 12, day: 11 }, "2026-12-11"), "2026-12-11");
  assert.equal(p.nextOccasionDay({ month: 12, day: 11 }, "2026-12-12"), "2027-12-11");
  assert.equal(p.nextOccasionDay({ month: 2, day: 29 }, "2027-01-01"), "2027-02-28");
  const mine = { ...got.tasks[0], title: "Sreeram's birthday", places: [{ ...got.tasks[0].places[0], date: "2026-12-11" }] };
  assert.equal(p.tasksOfOccasion([mine, got.tasks[1]], o.id).length, 1);
}
// Deleted from Google: gone from here too if it was not moved or finished; a birthday is kept.
{
  const ev = (title, key) => ({ ...gev(title, "2026-12-15", "11:00", 60), gone: 5 });
  const made = p.importEvents([], { "d@2026-12-15": gev("Call", "2026-12-15", "11:00", 60), "e@2026-12-15": gev("Pat's birthday", "2026-12-15", "", 60) }, [], newId, "2026-12-07");
  assert.equal(made.tasks.length, 2);
  assert.equal(made.tasks[0].origin, "google");
  const gone = p.importEvents(made.tasks, { "d@2026-12-15": ev("Call"), "e@2026-12-15": { ...ev("Pat's birthday"), time: "" } }, made.imported, newId, "2026-12-07");
  assert.deepEqual(gone.tasks.map(t => t.title), ["Pat's birthday"]);
  assert.equal(gone.deleted, 1);
  assert(!gone.imported.includes("d@2026-12-15")); // it comes back if it comes back in Google
  // Moved here: it stays, and no longer follows Google's time.
  const movedHere = made.tasks.map(t => t.title === "Call" ? { ...t, places: [{ ...t.places[0], time: "15:00" }] } : t);
  assert.equal(p.inSync(movedHere[0]), false);
  assert.equal(p.importEvents(movedHere, { "d@2026-12-15": ev("Call") }, made.imported, newId, "2026-12-07").tasks.length, 2);
  const later = p.importEvents(movedHere, { "d@2026-12-15": gev("Call", "2026-12-16", "12:00", 60) }, made.imported, newId, "2026-12-07").tasks[0];
  assert.equal(later.places[0].time, "15:00");
  assert.equal(later.places[0].date, "2026-12-15");
  // Not moved: it follows Google.
  assert.equal(p.importEvents(made.tasks, { "d@2026-12-15": gev("Call", "2026-12-16", "12:00", 60) }, made.imported, newId, "2026-12-07").tasks[0].places[0].time, "12:00");
  // Nearest first.
  const t = (title, date) => ({ ...made.tasks[0], id: title, title, places: date ? [{ ...made.tasks[0].places[0], date }] : [] });
  assert.deepEqual(p.byProximity([t("far", "2026-12-30"), t("none"), t("past", "2026-12-01"), t("near", "2026-12-09"), t("older", "2026-11-01")], "2026-12-08").map(x => x.title), ["near", "far", "past", "older", "none"]);
}
// A recurring event becomes one event with its recurrence on it.
{
  const inst = (id, date, title = "Office Hours", time = "22:30", length = 45) =>
    [`${btoa(`${id}_${date.replace(/-/g, "")}T170000Z me@x`)}@${date}`, { ...gev(title, date, time, length), eid: btoa(`${id}_${date.replace(/-/g, "")}T170000Z me@x`) }];
  const days = ["2026-12-10", "2026-12-14", "2026-12-17", "2026-12-21", "2026-12-24", "2026-12-28", "2026-12-31", "2027-01-04", "2027-01-11", "2027-01-14"]; // no 7 Jan: skipped
  const events = Object.fromEntries(days.map(d => inst("abc", d)));
  const first = p.importEvents([], events, [], newId, "2026-12-09");
  assert.equal(first.tasks.length, 1);
  const series = first.tasks[0];
  assert.equal(series.repeat, "twice");
  assert.equal(series.gcal, "series|abc");
  assert.equal(p.inSync(series), true);
  const all = [];
  for (let d = "2026-12-09"; d <= "2027-01-15"; d = p.addDays(d, 1)) if (p.occurrences(series, d).length) all.push(d);
  assert.deepEqual(all, days); // 7 Jan, which has no time of it in Google, is left out
  // Importing again changes nothing.
  assert.equal(p.importEvents(first.tasks, events, first.imported, newId, "2026-12-09").tasks, first.tasks);
  // Ones made one by one before are replaced by it, unless changed here (then that day is left out of the series).
  const single = days.map(d => p.importEvents([], { [inst("zzz", d)[0]]: inst("zzz", d)[1] }, [], newId, "2026-12-09")).map(r => r.tasks[0]);
  const old = single.map((t, i) => ({ ...t, gcal: inst("abc", days[i])[0] }));
  old[1] = { ...old[1], title: "Mine" };
  const merged = p.importEvents(old, events, old.map(t => t.gcal), newId, "2026-12-09").tasks;
  assert.deepEqual(merged.map(t => t.title).sort(), ["Mine", "Office Hours"]);
  const sr = merged.find(t => t.gcal === "series|abc");
  assert.equal(p.occurrences(sr, "2026-12-14").length, 0);
  assert.equal(p.occurrences(sr, "2026-12-17").length, 1);
  // Every time deleted in Google: the series goes.
  const goneAll = Object.fromEntries(Object.entries(events).map(([k, e]) => [k, { ...e, gone: 5 }]));
  const removed = p.importEvents(first.tasks, goneAll, first.imported, newId, "2026-12-09");
  assert.equal(removed.tasks.length, 0);
  assert.equal(removed.deleted, 1);
  // One that falls on the second Saturday each month, which no plain repeat gives.
  const acts = Object.fromEntries(["2026-12-12", "2027-01-09", "2027-02-13"].map(d => inst("act", d, "Pay bill", "18:00", 60)));
  const bill = p.importEvents([], acts, [], newId, "2026-12-09").tasks;
  assert.equal(bill.length, 1);
  assert.equal(bill[0].repeat, "nthweekday");
  assert.equal(p.occurrences(bill[0], "2027-03-13").length, 1);
  assert.equal(p.occurrences(bill[0], "2027-03-06").length, 0);
  // Different times, or only one seen: not joined.
  assert.equal(p.importEvents([], Object.fromEntries([inst("q", "2026-12-14"), inst("q", "2026-12-21", "Office Hours", "09:00")]), [], newId, "2026-12-09").tasks.length, 2);
  assert.equal(p.importEvents([], Object.fromEntries([inst("r", "2026-12-14")]), [], newId, "2026-12-09").tasks.length, 1);
  // Birthdays are never joined.
  assert.equal(p.importEvents([], Object.fromEntries([inst("b", "2026-12-14", "Pat's birthday", ""), inst("b", "2026-12-21", "Pat's birthday", "")]), [], newId, "2026-12-09").tasks.length, 2);
}
// A Google task is read as its name, "task: " and its name again.
assert.equal(p.cleanTitle("Sam from History Classtask: Sam from History Class"), "Sam from History Class");
assert.equal(p.cleanTitle("Finish task: report"), "Finish task: report");
// An entry saved before the event ID had a field of its own still has it in its key.
{
  const mk = (d, withEid) => { const eid = btoa(`old_${d.replace(/-/g, "")}T170000Z me@x`); return [`${eid}@${d}`, { ...gev("Class", d, "10:00", 60), ...(withEid ? { eid } : {}) }]; };
  const ev = Object.fromEntries([mk("2026-12-14", true), mk("2026-12-21", false), mk("2026-12-28", false)]);
  const r = p.importEvents([], ev, [], newId, "2026-12-09").tasks;
  assert.equal(r.length, 1);
  assert.equal(r[0].repeat, "weekly");
}
// A Google task that repeats is listed once for each time under an ID of its own: one event.
{
  const task = (id, date, title = "Pat from the class") => [`tasks_${id}@${date}`, { ...gev(`${title}task: ${title}`, date, "", 60), eid: `tasks_${id}` }];
  const r = p.importEvents([], Object.fromEntries([task("a1", "2027-01-23"), task("b2", "2028-01-23")]), [], newId, "2026-12-09").tasks;
  assert.equal(r.length, 1);
  assert.equal(r[0].repeat, "yearly");
  assert.equal(r[0].title, "Pat from the class");
  assert.equal(p.occurrences(r[0], "2028-01-23").length, 1);
  // Tasks of different names stay apart.
  assert.equal(p.importEvents([], Object.fromEntries([task("a1", "2027-01-23"), task("c3", "2028-01-23", "Someone else")]), [], newId, "2026-12-09").tasks.length, 2);
}
// A kind chosen by hand counts, and keeps an event out of a series.
{
  assert.equal(p.occasionOf("Pat from the class", "2027-01-23"), null);
  assert.deepEqual(p.occasionOf("Pat from the class", "2027-01-23", "birthday"), { id: "birthday|pat from the class|01-23", kind: "birthday", name: "Pat from the class", month: 1, day: 23 });
  const ev = { ...gev("Pat from the class", "2027-01-23", "", 60) };
  const one = p.importEvents([], { "t1@2027-01-23": ev }, [], newId, "2026-12-09").tasks[0];
  const chosen = { ...one, kind: "birthday" };
  const store = { data: { gcal: {}, prefs: {} }, get(k) { return this.data[k]; }, set(k, v) { this.data[k] = v; } };
  p.updateOccasions(store, [chosen]);
  assert.deepEqual(store.data.occasions.map(r => [r.name, r.month, r.day, r.kind]), [["Pat from the class", 1, 23, "birthday"]]);
  assert.equal(p.tasksOfOccasion([chosen, one], store.data.occasions[0].id).length, 1);
  // Two of the same kept as separate tasks, as chosen, are not joined into a series.
  const two = Object.fromEntries([["t1@2027-01-23", { ...ev, eid: "tasks_a" }], ["t2@2028-01-23", { ...ev, date: "2028-01-23", eid: "tasks_b" }]]);
  const made = p.importEvents([], two, [], newId, "2026-12-09");
  const classed = made.tasks.map(t => ({ ...t, kind: "birthday" }));
  assert.equal(p.importEvents(classed, two, made.imported, newId, "2026-12-09").tasks.length, classed.length);
}
// A plain event with the name and day of a saved birthday is another year of it.
{
  const rec = [{ id: "birthday|pat from the class|01-23", kind: "birthday", name: "Pat from the class", month: 1, day: 23 }];
  const mk = (title, date, extra = {}) => ({ id: title + date, title, repeat: "once", origin: "google", places: [{ id: "p", date, time: null, length: 60, moved: {}, done: {} }], ...extra });
  const out = p.classifyByOccasions([mk("Pat from the class", "2028-01-23"), mk("Pat from the class", "2028-02-23"), mk("Other", "2028-01-23"), mk("Pat from the class", "2028-01-23", { origin: undefined })], rec);
  assert.deepEqual(out.map(t => t.kind), ["birthday", undefined, undefined, undefined]);
  const none = [mk("Other", "2028-01-23")];
  assert.equal(p.classifyByOccasions(none, rec), none);
}
// A draft with no name is not copied, and one copied before is taken off if never edited.
{
  assert.equal(p.importEvents([], { "w@2026-12-20": gev("11:30pmPat Example27 December 2026 at 11:30pm to 28 December 2026 at 12:30am", "2026-12-20", "") }, [], newId, "2026-12-07").tasks.length, 0);
  assert.equal(p.importEvents([], { "t@2027-05-01": gev("10:30am", "2027-05-01", "") }, [], newId, "2026-12-07").tasks.length, 0); // a time is no name
  const onlyTime = { ...got.tasks[0], title: "10:30am", gcal: "t@2027-05-01", gcalSeen: { ...got.tasks[0].gcalSeen, title: "10:30am" } };
  assert.equal(p.importEvents([onlyTime], {}, [], newId, "2026-12-07").tasks.length, 0); // and one copied before is dropped
  assert.equal(p.importEvents([], { "n@2027-07-17": gev("No title", "2027-07-17", "13:00", 30) }, [], newId, "2026-12-07").tasks.length, 0);
  const draft = p.importEvents([], { "n@2026-12-10": gev("(No title)", "2026-12-10", "") }, [], newId, "2026-12-07");
  assert.equal(draft.tasks.length, 0);
  const old = { ...got.tasks[0], title: "(No title)", gcal: "n@2026-12-10", gcalSeen: { ...got.tasks[0].gcalSeen, title: "(No title)" } };
  const cleaned = p.importEvents([old], {}, [], newId, "2026-12-07");
  assert.equal(cleaned.tasks.length, 0);
  assert.equal(cleaned.removed, 1);
}
// Copying again changes nothing; Google changing the time moves it; our own edit survives.
const same = p.importEvents(got.tasks, { "a@2026-12-09": gev("Dentist", "2026-12-09") }, got.imported, newId, "2026-12-07");
assert.equal(same.tasks, got.tasks);
const edited = got.tasks.map(t => ({ ...t, title: "My title" }));
assert.equal(p.importEvents(edited, { "a@2026-12-09": gev("Dentist", "2026-12-09") }, got.imported, newId, "2026-12-07").tasks, edited);
const moved = p.importEvents(got.tasks, { "a@2026-12-09": gev("Dentist", "2026-12-09", "15:00", 45) }, got.imported, newId, "2026-12-07");
assert.equal(moved.count, 0);
assert.equal(moved.tasks[0].places[0].time, "15:00");
assert.equal(moved.tasks[0].length, 45);
// One deleted here is not brought back.
assert.equal(p.importEvents([], { "a@2026-12-09": gev("Dentist", "2026-12-09") }, got.imported, newId, "2026-12-07").tasks.length, 0);
  // Details come with the event, and a change to them leaves our edits to the title alone.
  const withDetails = { ...gev("Dentist", "2026-12-09"), details: { location: "Clinic", guests: [], links: [], description: "" } };
  const d1 = p.importEvents([], { k: withDetails }, [], newId, "2026-12-07");
  assert.equal(d1.tasks[0].details.location, "Clinic");
  const mine = d1.tasks.map(t => ({ ...t, title: "Mine" }));
  const d2 = p.importEvents(mine, { k: { ...withDetails, details: { ...withDetails.details, location: "Home" } } }, d1.imported, newId, "2026-12-07");
  assert.equal(d2.tasks[0].title, "Mine");
  assert.equal(d2.tasks[0].details.location, "Home");
  // Clutter: "All day" on names, and the same festival from several calendars.
  for (const [from, to] of [["Diwali All day", "Diwali"], ["Sreeram's birthdayAll day", "Sreeram's birthday"], ["Diwali, All day", "Diwali"], ["Diwali (all-day)", "Diwali"], ["All day: Diwali", "Diwali"], ["Alldays Out", "Alldays Out"], ["Holiday", "Holiday"]])
    assert.equal(p.cleanTitle(from), to, from);
  const fest = (title, calendarKey) => [calendarKey, { title, date: "2026-12-12", time: "", length: 60 }];
  const dup = p.importEvents([], Object.fromEntries([fest("Diwali All day", "a@x"), fest("Diwali", "b@x"), fest("diwali, All day", "c@x")]), [], newId, "2026-12-07");
  assert.equal(dup.tasks.length, 1);
  assert.equal(dup.tasks[0].title, "Diwali");
  // A later pass with a third copy adds nothing, and an older dirty, repeated pair is tidied.
  assert.equal(p.importEvents(dup.tasks, Object.fromEntries([fest("Diwali", "d@x")]), dup.imported, newId, "2026-12-07").tasks.length, 1);
  const dirty = ["a", "b"].map(k => ({ ...task("once", "2026-12-12", null), title: "Diwali All day", gcal: k, gcalSeen: { title: "Diwali All day", date: "2026-12-12", time: null, length: 30, details: null } }));
  const tidied = p.importEvents(dirty, Object.fromEntries([fest("Diwali All day", "a")]), ["a", "b"], newId, "2026-12-07");
  assert.deepEqual([tidied.tasks.length, tidied.removed, tidied.tasks[0].title], [1, 1, "Diwali"]);
  // An edited copy is kept, along with its name.
  const hand = [dirty[0], { ...dirty[1], title: "My Diwali plans" }];
  const kept = p.importEvents(hand, {}, ["a", "b"], newId, "2026-12-07");
  assert.deepEqual([kept.tasks.length, kept.removed], [2, 0]);
}

// Events coming up: all from tomorrow to seven days off, the soonest first, however lately they were scheduled.
{
  const at = (title, date, more = {}) => ({ title, repeat: "once", length: 30, done: false, ...more,
    places: [{ id: title, date, time: "09:00", length: 30, moved: {}, done: {}, added: new Date("2026-12-14T12:00").getTime() }] });
  const soon = tasks => p.upcomingWarnings(tasks, "2026-12-14").map(o => [o.task.title, o.days]);
  assert.deepEqual(soon([at("c", "2026-12-21"), at("a", "2026-12-15"), at("b", "2026-12-17")]), [["a", 1], ["b", 3], ["c", 7]]);
  assert.deepEqual(soon([at("today", "2026-12-14"), at("later", "2026-12-22"), at("done", "2026-12-16", { done: true }), at("Sam's birthday", "2026-12-16"),
    at("daily", "2026-12-16", { repeat: "daily" }), at("weekly", "2026-12-16", { repeat: "weekly" })]), []);
}

// A timed event's type: a task unless it has people or a link (meeting) or a place (event); a set type wins.
assert.equal(p.eventTypeOf({}), "task");
assert.equal(p.eventTypeOf({ where: "Cafe" }), "event");
assert.equal(p.eventTypeOf({ people: [{ email: "a@b.co" }] }), "meeting");
assert.equal(p.eventTypeOf({ link: "https://zoom.us/j/1", where: "Cafe" }), "meeting");
assert.equal(p.eventTypeOf({ type: "task", where: "Cafe" }), "task");

// A card on another goal's hours: the goal with most of its time, if that is half of it or more.
{
  const areas = [{ id: "a", start: 540, end: 600 }, { id: "b", start: 600, end: 720 }];
  assert.equal(p.goalUnder(undefined, areas, 540, 600), "a");
  assert.equal(p.goalUnder("a", areas, 540, 600), null);
  assert.equal(p.goalUnder("c", areas, 570, 660), "b");
  assert.equal(p.goalUnder("a", areas, 570, 630), null); // half on its own goal
  assert.equal(p.goalUnder("c", areas, 510, 570), "a");
  assert.equal(p.goalUnder("c", areas, 450, 570), null); // mostly on no goal's time
  assert.equal(p.goalUnder("c", [], 540, 600), null);
  const family = (x, y) => x === y || (x === "sub" && y === "a");
  assert.equal(p.goalUnder("sub", areas, 540, 600, family), null);
}

// The Plan page's scripts share one scope, where a second function of a name silently replaces the first
// (which once turned the calendar's events into goal capsules).
{
  const fs = require("node:fs");
  const names = ["plan.js", "modes.js", "timesheet.js", "timesheet-core.js"].flatMap(file => [...fs.readFileSync(`${__dirname}/static/${file}`, "utf8")
    .matchAll(/^(?:async )?(?:function\*? |const |let |var )([$\w]+)/gm)].map(m => m[1]));
  require("node:assert").deepEqual(names.filter((name, i) => names.indexOf(name) !== i), []);
}
