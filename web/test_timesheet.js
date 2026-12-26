// Run with: node web/test_timesheet.js
const assert = require("node:assert");
const t = require("./static/timesheet-core.js");

let ids = 0;
const newId = () => `n${++ids}`;
const now = { date: "2027-01-05", minute: 15 * 60 + 10 };
const day = "2027-01-04";
const paint = (list, start, end, goal = "a", date = day) => t.paintEntries(list, { goal, name: goal.toUpperCase(), date, start, end }, now, newId);
const spans = list => list.map(e => [e.goal, e.start, e.end]);

// Painting fills only free time, and joins what touches.
let list = paint([], 600, 615);
list = paint(list, 615, 660);
assert.deepEqual(spans(list), [["a", 600, 660]]);
assert.equal(paint(list, 600, 660), list);
list = paint(list, 570, 720, "b");
assert.deepEqual(spans(list), [["b", 570, 600], ["a", 600, 660], ["b", 660, 720]]);

// Nothing ahead of now: today stops at the last quarter hour gone by.
assert.deepEqual(paint([], 900, 960, "a", now.date), []);
assert.deepEqual(spans(paint([], 870, 960, "a", now.date)), [["a", 870, 900]]);
assert.deepEqual(paint([], 600, 660, "a", "2027-01-06"), []);

// Notes of their own keep stretches apart; an empty one joins.
const entry = (id, start, end, note = "") => ({ id, goal: "a", name: "A", date: day, start, end, note });
assert.equal(t.joinEntries([entry("1", 600, 660, "x"), entry("2", 660, 720, "y")]).length, 2);
assert.deepEqual(t.joinEntries([entry("1", 600, 660, "x"), entry("2", 660, 720)]), [entry("1", 600, 720, "x")]);

// Erasing cuts, and a cut in two keeps the note on both.
const cut = t.eraseEntries([entry("1", 600, 720, "x")], { date: day, start: 630, end: 645 }, newId);
assert.deepEqual(cut.map(e => [e.start, e.end, e.note]), [[600, 630, "x"], [645, 720, "x"]]);
assert.notEqual(cut[0].id, cut[1].id);
assert.deepEqual(t.eraseEntries(cut, { date: day, start: 0, end: 1440 }, newId), []);
assert.equal(t.eraseEntries(cut, { date: day, start: 0, end: 15 }, newId), cut);

// Saving one as typed.
const base = [entry("1", 600, 660)];
const save = e => t.saveEntry(base, { ...entry("2", 660, 720), ...e }, now);
assert.equal(save({}).entries.length, 2);
assert.match(save({ start: 645 }).problem, /overlaps/);
assert.match(save({ end: 660 }).problem, /after the start/);
assert.match(save({ date: "2027-01-06" }).problem, /gone by/);
assert.match(save({ date: now.date, start: 900, end: 915 }).problem, /gone by/);
assert.match(save({ date: "" }).problem, /day/);
assert.match(save({ start: NaN }).problem, /times/);
assert.equal(t.saveEntry(base, entry("1", 615, 675), now).entries.length, 1); // moved, not doubled

assert.equal(t.entryHours([entry("1", 600, 675), entry("2", 840, 885)]), 2);
assert.equal(t.entriesBetween(list, "b", day, day).length, 2);
assert.equal(t.entriesBetween(list, "b", "2027-01-05", "2027-01-09").length, 0);
assert.equal(t.timesheetCsv([entry("1", 600, 675, 'API "v2", review'), entry("2", 1425, 1440, "=1+1")]),
  'Date,Start,End,Hours,Note\r\n2027-01-04,10:00,11:15,1.25,"API ""v2"", review"\r\n2027-01-04,23:45,24:00,0.25,\'=1+1\r\nTotal,,,1.50,\r\n');

console.log("timesheet tests passed");
