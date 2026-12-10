// Run with: node web/test_routine.js
const assert = require("node:assert");
Object.assign(globalThis, require("./static/plan-core.js"));
const r = require("./static/routine-core.js");

assert.equal(r.typeOf({}), "Work");
assert.equal(r.typeOf({ type: "Health" }), "Health");
assert.equal(r.typeOf({ type: "Nonsense" }), "Work");
assert.equal(r.typeOf({ type: "Build" }), "Build");
assert.equal(r.typeOf({ type: "Help" }), "Help");
assert.equal(r.typeOf({ type: "Relax" }), "Relax");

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
// (the warning before the meeting itself comes just ahead of it, so it stays)
assert.deepEqual(quiet.map(a => a.id), ["wake", "stage0", "stage1", "event m 09:00", "g 0 start", "bed"]);
assert.equal(r.isMeeting({ title: "Buy milk" }), false);
assert.equal(r.isMeeting({ title: "Call", link: "https://zoom.us/j/1" }), true);
// An ordinary event does not silence anything, and has its own warning.
const milk = { ...meeting, title: "Buy milk\nfrom the shop" };
assert.equal(r.alarmsFor("2026-12-14", routine, [goal], [milk]).length, plain.length + 1);
const warned = r.alarmsFor("2026-12-14", routine, [], [milk]).find(a => a.id === "event m 09:00");
assert.deepEqual([warned.at, warned.text, warned.sound], [530, "Buy milk starts in 10 minutes", "voice"]);
const noEventWarn = id => !r.alarmsFor("2026-12-14", ...id).some(a => a.id.startsWith("event "));
assert(noEventWarn([{ ...routine, eventWarnMinutes: 0 }, [], [milk]]));
assert(noEventWarn([routine, [], [{ ...milk, done: true }]]));
assert(noEventWarn([routine, [], [{ ...milk, places: [{ ...milk.places[0], time: null }] }]]));
assert.equal(r.alarmsFor("2026-12-14", { ...routine, eventWarnMinutes: 15, eventWarnSound: "chime", eventWarnRepeat: true }, [], [milk])
  .find(a => a.id.startsWith("event ")).repeat, true);

assert.equal(r.routineLines(null, 1).length, 2); // on unless switched off
assert.deepEqual(r.routineLines({ enabled: false }, 1), []);
{
  // 2026-12-14 is a Monday: its travel, and the stretch spent getting ready.
  const goals = [{ id: "g", name: "Study", slots: [{ day: 1, start: 600, end: 660 }], travelBefore: 30, travelAfter: 20 },
    { id: "h", name: "Off", inactive: true, slots: [{ day: 1, start: 0, end: 60 }], travelBefore: 30 }];
  assert.deepEqual(r.travelBands(goals, 1).map(b => [b.start, b.end, b.label]), [[570, 600, "Travel to Study"], [660, 680, "Travel from Study"]]);
  assert.deepEqual(r.travelBands(goals, 2), []);
  assert.deepEqual(r.routineBand(null, 1), { start: 330, end: 405, label: "Getting ready" });
  assert.deepEqual(r.routineBand(null, 6), { start: 420, end: 480, label: "Getting ready (holiday)" });
  assert.equal(r.routineBand({ enabled: false }, 1), null);
}
assert.deepEqual(r.routineLines({ wake: "07:00", bed: "23:30" }).map(l => l.at), [420, 1410]);

// Holidays have their own wake time and steps; working days use the routine's own.
{
  const mine = r.routineOf({ wake: "05:30", off: { wake: "08:00", stages: [{ name: "Laze", minutes: 30, sound: "voice" }] } });
  assert.equal(mine.enabled, true); // on unless switched off
  assert.deepEqual(mine.offDays, [0, 6]);
  assert.equal(r.profileOn(mine, 1).kind, "work");
  assert.equal(r.profileOn(mine, 6).wake, "08:00");
  // 2026-12-19 is a Saturday, 2026-12-14 a Monday.
  const sat = r.alarmsFor("2026-12-19", mine, [], []).map(a => [a.id, a.at]);
  assert.deepEqual(sat.slice(0, 2), [["wake", 480], ["stage0", 480]]);
  assert.equal(r.alarmsFor("2026-12-14", mine, [], []).find(a => a.id === "wake").at, 330);
  assert.equal(r.routineOf({ offDays: [3] }).offDays.length, 1); // Wednesday off
  assert.equal(r.alarmsFor("2026-12-16", r.routineOf({ offDays: [3] }), [], []).find(a => a.id === "wake").at, 420);
  assert.deepEqual(r.routineLines({}, 6).map(l => l.at), [420, 1350]);
  assert.deepEqual(r.routineLines({}, 1).map(l => l.at), [330, 1350]);
  // The morning's clock: before waking, in a step, and over.
  assert.deepEqual(r.morningState(mine, 1, 5 * 3600), { phase: "before", wait: 1800 });
  assert.deepEqual(r.morningState(mine, 1, 5.5 * 3600 + 60), { phase: "step", index: 0, left: 840 });
  assert.equal(r.morningState(mine, 1, 6 * 3600 + 5 * 60).index, 2);
  assert.equal(r.morningState(mine, 1, 12 * 3600).phase, "after");
  // The lock is for working days, from waking until the steps are over, and only if chosen.
  assert.equal(r.lockWindow(mine, 1), null);
  assert.deepEqual(r.lockWindow({ ...mine, lockUntilReady: true }, 1), { from: 330, until: 405 });
  assert.equal(r.lockWindow({ ...mine, lockUntilReady: true }, 6), null);
}
console.log("routine tests passed");
