// Run with: node web/test_routine.js
const assert = require("node:assert");
Object.assign(globalThis, require("./static/plan-core.js"));
const r = require("./static/routine-core.js");

assert.equal(r.typeOf({}), "Work");
assert.equal(r.typeOf({ type: "Health" }), "Health");
assert.equal(r.typeOf({ type: "Nonsense" }), "Work");

const routine = r.routineOf({ enabled: true, wake: "06:00", bed: "22:00", warnMinutes: 10,
  stages: [{ name: "Wash", minutes: 15, sound: "voice" }, { name: "Dress", minutes: 5, sound: "chime" }] });
assert.equal(r.readyMinutes(routine), 20);
assert.deepEqual(r.alarmsFor("2026-12-14", { ...routine, enabled: false }, [], []), []);

// 2026-12-14 is a Monday.
const goal = { id: "g", name: "Study", met: false, inactive: false, travelBefore: 30, slots: [{ day: 1, start: 600, end: 660 }] };
const plain = r.alarmsFor("2026-12-14", routine, [goal], []);
assert.deepEqual(plain.map(a => [a.id, a.at]),
  [["wake", 360], ["stage0", 360], ["stage1", 375], ["g 0 warn", 560], ["g 0 leave", 570], ["g 0 start", 600], ["bed", 1320]]);
assert.equal(r.alarmsFor("2026-12-15", routine, [goal], []).some(a => a.id.startsWith("g ")), false);
assert.equal(r.alarmsFor("2026-12-14", routine, [{ ...goal, inactive: true }], []).some(a => a.id.startsWith("g ")), false);
assert.equal(r.alarmsFor("2026-12-14", { ...routine, wakeSound: "none" }, [], []).some(a => a.id === "wake"), false);

// Nothing sounds during a meeting.
const meeting = { id: "m", title: "Team meeting", repeat: "once", length: 60, done: false,
  places: [{ id: "p", date: "2026-12-14", time: "09:00", length: 60, moved: {}, done: {} }] };
const quiet = r.alarmsFor("2026-12-14", routine, [goal], [meeting]);
assert.deepEqual(quiet.map(a => a.id), ["wake", "stage0", "stage1", "g 0 start", "bed"]);
assert.equal(r.isMeeting({ title: "Buy milk" }), false);
assert.equal(r.isMeeting({ title: "Call", link: "https://zoom.us/j/1" }), true);
// An ordinary event does not silence anything.
assert.equal(r.alarmsFor("2026-12-14", routine, [goal], [{ ...meeting, title: "Buy milk" }]).length, plain.length);

assert.deepEqual(r.routineLines(null), []);
assert.deepEqual(r.routineLines({ wake: "07:00", bed: "23:30" }).map(l => l.at), [420, 1410]);
console.log("routine tests passed");
