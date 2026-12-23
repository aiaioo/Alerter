// Run with: node web/test_routine.js
const assert = require("node:assert");
Object.assign(globalThis, require("./static/plan-core.js"));
const r = require("./static/routine-core.js");

const routine = r.routineOf({ enabled: true, wake: "06:00", bed: "22:00", warnMinutes: 10, warnAgain: 0, eventEarlyMinutes: [],
  stages: [{ name: "Wash", minutes: 15, sound: "voice" }, { name: "Dress", minutes: 5, sound: "chime" }] });
assert.equal(r.readyMinutes(routine), 20);
assert.deepEqual(r.alarmsFor("2026-12-14", { ...routine, enabled: false }, [], []), []);

// 2026-12-14 is a Monday.
const goal = { id: "g", name: "Study", met: false, inactive: false, travelBefore: 30, slots: [{ day: 1, start: 600, end: 660 }] };
const plain = r.alarmsFor("2026-12-14", routine, [goal], []);
assert.deepEqual(plain.map(a => [a.id, a.at]),
  [["wake", 360], ["stage0", 360], ["stage1", 375], ["g 0@600 warn", 560], ["g 0@600 leave", 570], ["g 0@600 start", 600], ["sleepBefore0", 1305], ["bed", 1320], ["sleepAfter0", 1325]]);
const twice = r.alarmsFor("2026-12-14", { ...routine, warnAgain: 20 }, [goal], []).filter(a => a.id.startsWith("g "));
assert.deepEqual(twice.map(a => [a.id, a.at]), [["g 0@600 warn", 560], ["g 0@600 again", 550], ["g 0@600 leave", 570], ["g 0@600 start", 600]].sort((a, b) => a[1] - b[1]));
assert.equal(r.alarmsFor("2026-12-14", { ...routine, warnAgain: 10 }, [goal], []).filter(a => a.id.startsWith("g ")).length, 3);
// A goal moved to another time has alarms of its own, so that ones heard at the old time don't silence them.
const moved = { ...goal, slots: [{ day: 1, start: 630, end: 690 }] };
const idsOf = g => r.alarmsFor("2026-12-14", routine, [g], []).filter(a => a.id.startsWith("g ")).map(a => a.id);
assert(idsOf(goal).every(id => !idsOf(moved).includes(id)));
assert.equal(r.alarmsFor("2026-12-15", routine, [goal], []).some(a => a.id.startsWith("g ")), false);
assert.equal(r.alarmsFor("2026-12-14", routine, [{ ...goal, inactive: true }], []).some(a => a.id.startsWith("g ")), false);
assert.equal(r.alarmsFor("2026-12-14", { ...routine, wakeSound: "none" }, [], []).some(a => a.id === "wake"), false);

// Nothing sounds during a meeting.
const meeting = { id: "m", title: "Team meeting", repeat: "once", length: 60, done: false,
  places: [{ id: "p", date: "2026-12-14", time: "09:00", length: 60, moved: {}, done: {} }] };
const quiet = r.alarmsFor("2026-12-14", routine, [goal], [meeting]);
// (the warning before the meeting itself comes just ahead of it, so it stays)
assert.deepEqual(quiet.map(a => a.id), ["wake", "stage0", "stage1", "event m 09:00", "event m 09:00 again", "g 0@600 start", "sleepBefore0", "bed", "sleepAfter0"]);
assert.equal(r.isMeeting({ title: "Buy milk" }), false);
assert.equal(r.isMeeting({ title: "Call", link: "https://zoom.us/j/1" }), true);
// An ordinary event does not silence anything, and has its own warning.
const milk = { ...meeting, title: "Buy milk\nfrom the shop" };
assert.equal(r.alarmsFor("2026-12-14", routine, [goal], [milk]).length, plain.length + 2);
const warned = r.alarmsFor("2026-12-14", routine, [], [milk]).find(a => a.id === "event m 09:00");
assert.deepEqual([warned.at, warned.text, warned.sound], [510, "Buy milk starts in 30 minutes", "voice"]);
// A second, closer warning, 5 minutes before by default; not twice at the same time.
assert.deepEqual(r.alarmsFor("2026-12-14", routine, [], [milk]).filter(a => a.id.startsWith("event ")).map(a => [a.id, a.at, a.text]),
  [["event m 09:00", 510, "Buy milk starts in 30 minutes"], ["event m 09:00 again", 535, "Buy milk starts in 5 minutes"]]);
assert.equal(r.alarmsFor("2026-12-14", { ...routine, eventWarnAgain: 30 }, [], [milk]).filter(a => a.id.startsWith("event ")).length, 1);
assert.deepEqual(r.alarmsFor("2026-12-14", { ...routine, eventWarnMinutes: 0 }, [], [milk]).filter(a => a.id.startsWith("event ")).map(a => a.id), ["event m 09:00 again"]);
const noEventWarn = id => !r.alarmsFor("2026-12-14", ...id).some(a => a.id.startsWith("event "));
assert(noEventWarn([{ ...routine, eventWarnMinutes: 0, eventWarnAgain: 0 }, [], [milk]]));
assert(noEventWarn([routine, [], [{ ...milk, done: true }]]));
assert(noEventWarn([routine, [], [{ ...milk, places: [{ ...milk.places[0], time: null }] }]]));
assert.equal(r.alarmsFor("2026-12-14", { ...routine, eventWarnMinutes: 15, eventWarnSound: "chime", eventWarnRepeat: true }, [], [milk])
  .find(a => a.id.startsWith("event ")).repeat, true);


// The sleep routine: get ready (the first step repeats until heard, then says the rest need no
// answer), go to bed, then soft music for 15 minutes. Everything after the first step is quiet.
{
  const sleepAlarms = r.alarmsFor("2026-12-14", routine, [], []).filter(a => /^(sleep|bed)/.test(a.id));
  assert.deepEqual(sleepAlarms.map(a => [a.id, a.at, a.sound, a.repeat, !!a.quiet]),
    [["sleepBefore0", 1305, "voice", true, false], ["bed", 1320, "voice", false, true], ["sleepAfter0", 1325, "lullaby", false, true]]);
  assert.equal(sleepAlarms[0].afterHeard, "You don't have to respond to the rest.");
  assert.equal(sleepAlarms[0].text, "Time to get ready for bed. Put any devices that need charging on their chargers.");
  assert.equal(sleepAlarms[1].text, "Time for bed. Pull the covers over you, and turn off the lights.");
  assert.equal(sleepAlarms[2].minutes, 15); // soft music plays for its 15 minutes
  // More steps: laid out back from bed time, and a step after the first has no repeat.
  const more = r.routineOf({ ...routine, sleepBefore: [{ name: "Tidy", minutes: 10, sound: "voice", repeat: true }, { name: "Wash", minutes: 5, sound: "voice", repeat: true }] });
  const t = r.sleepTimes(more);
  assert.deepEqual([t.getReady[0].start, t.getReady[1].start, t.goToBed.start, t.goToBed.end, t.then[0].start, t.end], [1305, 1315, 1320, 1325, 1325, 1340]);
  const ids = r.alarmsFor("2026-12-14", more, [], []).filter(a => a.id.startsWith("sleepBefore"));
  assert.deepEqual(ids.map(a => [a.repeat, !!a.quiet]), [[true, false], [false, true]]);
  assert.deepEqual(r.alarmsFor("2026-12-14", r.routineOf({ ...routine, sleepBefore: [], sleepAfter: [] }), [], []).filter(a => /^(sleep|bed)/.test(a.id)).map(a => a.id), ["bed"]);
  // Only the first step can ask for an answer, whatever has been saved for the others.
  const pushy = r.routineOf({ ...routine, bedRepeat: true, sleepAfter: [{ name: "Music", minutes: 15, sound: "lullaby", repeat: true, afterHeard: "Hello" }],
    sleepBefore: [{ name: "A", minutes: 5, sound: "voice", repeat: true }, { name: "B", minutes: 5, sound: "voice", repeat: true, afterHeard: "Hi" }] });
  const sleepy = r.alarmsFor("2026-12-14", pushy, [], []).filter(a => /^(sleep|bed)/.test(a.id));
  assert.deepEqual(sleepy.map(a => [a.id, a.repeat, !!a.quiet, a.afterHeard]),
    [["sleepBefore0", true, false, undefined], ["sleepBefore1", false, true, undefined], ["bed", false, true, undefined], ["sleepAfter0", false, true, undefined]]);
  assert.equal(r.routineOf(null).bedName, "Get into bed");
  assert.equal(r.routineOf(null).sleepBefore[0].repeat, true);
  assert.equal(r.routineOf(null).voice, ""); // the best voice, unless one is chosen
  assert.notEqual(r.routineOf(null).sleepBefore, r.routineOf(null).sleepBefore); // copies, so editing a draft is safe
}

// Hours of sleep until the next wake-up: 22:30 to 05:30 on a working day, 07:00 on a holiday.
{
  const night = r.routineOf({ bed: "22:30" }); // Thursday 2026-12-10: Friday is a working day
  assert.equal(r.sleepMinutes(night, 4), 7 * 60);
  assert.equal(r.sleepMinutes(night, 5), 8 * 60 + 30); // Friday night: Saturday's holiday wake is 07:00
  assert.equal(r.sleepMinutes(night, 4, 23 * 60 + 30), 6 * 60); // if one went to bed later
  assert.equal(r.sleepMinutes(r.routineOf({ bed: "00:30" }), 5), 5 * 60); // after midnight: this morning's wake-up
  assert.equal(r.hoursText(450), "7 h 30 min");
  assert.equal(r.hoursText(420), "7 h");
  // The eighths slept through: 22:30 to 05:30 falls in 21–24, 00–03 and 03–06.
  const eighths = r.sleepEighths(night, 4);
  assert.deepEqual(eighths.map(e => e.spans.length > 0), [true, true, false, false, false, false, false, true]);
  assert.deepEqual(eighths[0].spans, [[0, 180]]);
  assert.deepEqual(eighths[1].spans, [[180, 330]]);
  assert.deepEqual(eighths[7].spans, [[1350, 1440]]);
}


// Waking up is kind and gentle, and can be put in the user's own words.
{
  const wake = r.alarmsFor("2026-12-14", routine, [], []).find(a => a.id === "wake");
  assert.equal(wake.text, "Good morning. It's 6:00. Time to wake up, gently. There's no rush, but the day is waiting for you.");
  assert.equal(wake.style, "gentle");
  assert.equal(r.alarmsFor("2026-12-14", routine, [], []).find(a => a.id === "stage0").style, undefined); // only waking is gentle
  assert.equal(r.alarmsFor("2026-12-14", { ...routine, wakeSay: "Rise and shine, love." }, [], []).find(a => a.id === "wake").text, "Rise and shine, love.");
  const holiday = r.alarmsFor("2026-12-13", { ...routine, off: { wake: "08:00", wakeSound: "voice", wakeSay: "Sleep in a little more.", stages: [] } }, [], []);
  assert.equal(holiday.find(a => a.id === "wake").text, "Sleep in a little more."); // a holiday has its own words
}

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
  assert.equal(r.lockWindow({ ...mine, lockUntilReady: false }, 1), null);
  assert.deepEqual(r.lockWindow(mine, 1), { from: 330, until: 405 }); // on unless switched off
  assert.deepEqual(r.lockWindow({ ...mine, lockUntilReady: true }, 1), { from: 330, until: 405 });
  assert.equal(r.lockWindow({ ...mine, lockUntilReady: true }, 6), null);
}
// Deferring waking up, or going to bed, 30 minutes at a time.
{
  const mine = r.routineOf({});
  const day = "2026-12-14"; // a Monday
  const shifts = { [day]: { wake: { by: 60, deferrals: [{ at: "05:30", by: 30 }, { at: "06:00", by: 30 }], heard: "06:31" }, sleep: { by: 30, deferrals: [{ at: "22:15", by: 30 }] } } };
  assert.deepEqual(r.shiftOf(shifts, day), { wake: 60, sleep: 30 });
  assert.deepEqual(r.shiftOf(shifts, "2026-12-15"), { wake: 0, sleep: 0 });
  assert.deepEqual(r.shiftOf(undefined, day), { wake: 0, sleep: 0 });
  assert.equal(r.laterBy("05:30", 30), "06:00");
  // A time moved for one day only, which the day's deferrals then count from.
  const moved = { [day]: { moved: { wake: "06:15", sleep: "23:15", junk: "x" }, wake: { by: 30 } } };
  assert.deepEqual(r.shiftOf(moved, day), { wake: 30, sleep: 0, moved: { wake: "06:15", sleep: "23:15" } });
  assert.deepEqual(r.shiftOf({ [day]: { moved: { wake: "25:00" } } }, day), { wake: 0, sleep: 0 });
  const mv = r.withShift(mine, 1, r.shiftOf(moved, day));
  assert.equal(mv.wake, "06:45");
  assert.equal(mv.bed, "23:15");
  assert.equal(r.withShift(mine, 1, r.shiftOf(moved, "2026-12-15")).wake, mine.wake);
  const late = r.alarmsFor(day, mine, [], [], r.shiftOf(shifts, day));
  assert.deepEqual(late.filter(a => a.id.startsWith("wake") || a.id.startsWith("stage")).slice(0, 2).map(a => [a.id, a.at, a.defer]), [["wake+60", 390, "wake"], ["stage0+60", 390, undefined]]);
  assert.ok(late.some(a => a.id === "bed+30" && a.at === 22 * 60 + 60) && late.some(a => a.id === "sleepBefore0+30" && a.defer === "sleep"));
  assert.ok(r.alarmsFor(day, mine, [], []).every(a => !a.id.includes("+")));
  // Holidays move their own wake time.
  assert.equal(r.alarmsFor("2026-12-19", mine, [], [], { wake: 30, sleep: 0 }).find(a => a.id.startsWith("wake")).at, 450);
  // The calendar: the band and the lines follow the deferral, and the log marks each deferral and the time up.
  assert.deepEqual(r.routineBand({}, 1, r.shiftOf(shifts, day)), { start: 390, end: 465, label: "Getting ready" });
  assert.deepEqual(r.routineLines({}, 1, shifts[day]).map(l => [l.kind, l.at]),
    [["wake", 390], ["bed", 1380], ["deferred", 330], ["deferred", 360], ["was-up", 391], ["deferred", 1335]]);
  assert.deepEqual(r.routineLines({}, 1).map(l => l.kind), ["wake", "bed"]);
  assert.ok(r.canDefer(mine, "wake", { wake: 600 }) && r.canDefer(mine, "sleep", { sleep: 0 }) && !r.canDefer(r.routineOf({ bed: "23:45" }), "sleep", { sleep: 0 }));
}
// Once the wake-up is heard it tells the day's events (every timed one not done, in order); a deferral doesn't.
{
  const ev = (id, title, time, done = false) => ({ id, title, repeat: "once", done, due: null, dueTime: null, places: [{ id: "p", date: "2026-12-14", time, length: 30, moved: {}, done: {} }] });
  const wakeOf = (tasks, shift) => r.alarmsFor("2026-12-14", routine, [], tasks, shift).find(a => a.id.startsWith("wake"));
  const day = [ev("b", "Dentist\nbring forms", "11:30"), ev("a", "Standup", "09:00"), ev("c", "Done thing", "10:00", true), ev("d", "No time", null)];
  assert.equal(wakeOf(day).afterHeard, "Today you have 2 events: Standup at 09:00, Dentist at 11:30.");
  assert.equal(wakeOf([ev("a", "Standup", "09:00")]).afterHeard, "Today you have one event: Standup at 09:00.");
  assert.equal("afterHeard" in wakeOf([]), false);
  assert.equal("afterHeard" in wakeOf([ev("c", "Done thing", "10:00", true)]), false);
  // Deferred, the wake-up that follows says it too.
  const later = wakeOf(day, { wake: 30, sleep: 0 });
  assert.deepEqual([later.id, later.defer, later.afterHeard], ["wake+30", "wake", "Today you have 2 events: Standup at 09:00, Dentist at 11:30."]);
}
// Something in the night, past bed time (22:00): one alarm an hour before bed says what.
{
  const night = { id: "n", name: "Night shift", slots: [{ day: 1, start: 1410, end: 1439 }, { day: 2, start: 90, end: 150 }] };
  const call = { id: "c", title: "Late call\nnotes", repeat: "once", done: false, due: null, dueTime: null, places: [{ id: "p", date: "2026-12-14", time: "23:45", length: 30, moved: {}, done: {} }], done: false };
  const found = (goals, tasks, next, shift) => r.alarmsFor("2026-12-14", routine, goals, tasks, shift, next).filter(a => a.id.startsWith("night"));
  let [heads] = found([night], [], [night]);
  assert.deepEqual([heads.id, heads.at, heads.sound, heads.repeat], ["night 0:1410,1:90", 1260, "voice", false]);
  assert.equal(heads.text, "You have Night shift at 23:30, Night shift at 01:30 after midnight scheduled in your sleeping hours. Set an alarm to wake up in time.");
  assert.equal(found([], [], []).length, 0); // nothing in the night, no alarm
  assert.match(found([], [call], [])[0].text, /^You have Late call at 23:45 scheduled/); // an event too, by its first line
  assert.equal(found([], [{ ...call, places: [{ ...call.places[0], time: "21:30" }] }], []).length, 0); // before bed time
  assert.equal(found([], [{ ...call, done: true }], []).length, 0); // done
  assert.equal(found([night], [], [{ ...night, slots: [{ day: 2, start: 400, end: 450 }] }]).length, 1); // tomorrow's 06:40 is after waking at 06:00: only tonight's
  assert.equal(found([{ ...night, slots: [] }], [], [{ ...night, slots: [{ day: 2, start: 400, end: 450 }] }]).length, 0);
  assert.equal(found([night], [], [night], undefined).length, 1);
  assert.equal(r.alarmsFor("2026-12-14", { ...routine, nightWarnMinutes: 0 }, [night], [], undefined, [night]).filter(a => a.id.startsWith("night")).length, 0); // switched off
  // Done events and goals that are met or inactive don't count; events do.
  assert.equal(found([{ ...night, met: true }], [], [{ ...night, met: true }]).length, 0);
  // All of them are said, however many.
  const many = ["A", "B", "C", "D", "E"].map((title, i) => ({ ...call, id: title, title, places: [{ id: "p", date: "2026-12-14", time: `23:${10 + i * 10}`, length: 10, moved: {}, done: {} }] }));
  const [all] = found([], many, []);
  assert.equal(all.text, "You have A at 23:10, B at 23:20, C at 23:30, D at 23:40, E at 23:50 scheduled in your sleeping hours. Set an alarm to wake up in time.");
  // An event soon after waking (within 3 hours of 06:00 tomorrow) is told of too, but a goal is not.
  const dentist = (time, repeat = "once") => ({ ...call, id: "d", title: "Dentist", places: [{ id: "p", date: "2026-12-15", time, length: 30, moved: {}, done: {} }] });
  const [morning] = found([], [dentist("08:00")], []);
  assert.equal(morning.text, "You have Dentist at 08:00 soon after you wake. Set an alarm to wake up in time.");
  assert.equal(found([], [dentist("09:00")], []).length, 0); // 3 hours after waking is not within it
  assert.equal(found([], [dentist("08:59")], []).length, 1);
  assert.equal(found([], [], [{ ...night, slots: [{ day: 2, start: 420, end: 450 }] }]).length, 0); // a goal at 07:00 is not an event
  const [both] = found([], [dentist("08:00"), { ...dentist("01:00"), id: "e", title: "Flight" }], []);
  assert.equal(both.text, "You have Flight at 01:00 after midnight, Dentist at 08:00 soon after you wake. Set an alarm to wake up in time.");
  // The deferral of today's waking does not move tomorrow's wake-up, nor does it hide tonight.
  assert.equal(found([night], [], [{ ...night, slots: [{ day: 2, start: 370, end: 450 }] }], { wake: 30, sleep: 0 }).length, 1);
}
console.log("routine tests passed");

// Alarms follow the hours painted on the Plan page for today, and the Goals page's for other days.
{
  Object.assign(globalThis, require("./static/weeks-core.js"));
  const rr = require("./static/routine-core.js");
  const g = { id: "g", name: "AI", slots: [{ day: 1, start: 255, end: 300 }, { day: 2, start: 255, end: 300 }] };
  const actuals = { "2026-12-14": { slots: [["g", 1, 360, 420], ["g", 2, 255, 300]] } };
  const day = (key, today) => rr.goalsForAlarms([g], null, actuals, key, today)[0].slots.filter(s => s.day === new Date(key + "T12:00").getDay());
  assert.deepEqual(day("2026-12-14", "2026-12-14"), [{ day: 1, start: 360, end: 420 }]);
  assert.deepEqual(day("2026-12-15", "2026-12-14"), [{ day: 2, start: 255, end: 300 }]);
  assert.deepEqual(rr.goalsForAlarms([g], null, {}, "2026-12-14", "2026-12-14"), [g]);
}

// Far-ahead warnings: not for a meeting, unless it is at an unusual time.
{
  const usual = r.routineOf({ wake: "05:30", offDays: [0, 6] });
  const ahead = (title, date, time) => r.alarmsFor(date, usual, [], [{ id: "x", title, repeat: "once", length: 30, done: false,
    places: [{ id: "p", date, time, length: 30, moved: {}, done: {} }] }]).filter(a => a.id.includes("ahead")).map(a => Number(a.id.split("ahead")[1]));
  assert.deepEqual(ahead("Dentist", "2026-12-14", "15:00"), [480, 240, 120, 60]);
  assert.deepEqual(ahead("Team meeting", "2026-12-14", "15:00"), [120, 60]);
  assert.deepEqual(ahead("Team meeting", "2026-12-14", "19:00"), [480, 240, 120, 60]);
  assert.deepEqual(ahead("Team meeting", "2026-12-19", "16:00"), [480, 240, 120, 60]); // a Saturday
  assert(!r.farWarned(usual, { title: "Call", people: ["a@b.c"] }, "2026-12-14", "09:00"));
  assert(r.farWarned(usual, { title: "Call", people: ["a@b.c"] }, "2026-12-14", "08:30"));
}

// A song before the wake-up: only for a link to a YouTube video, and on the wake-up alarm alone.
{
  const rr = require("./static/routine-core.js");
  for (const link of ["https://www.youtube.com/watch?v=dQw4w9WgXcQ", "youtu.be/dQw4w9WgXcQ", "https://music.youtube.com/watch?list=a&v=dQw4w9WgXcQ&t=2", "https://youtube.com/shorts/dQw4w9WgXcQ"]) assert.equal(rr.youtubeVideo(link), "dQw4w9WgXcQ", link);
  for (const link of ["", undefined, "https://example.com/watch?v=dQw4w9WgXcQ", "https://youtube.com/@someone", "youtu.be/short", "https://evil.com/youtu.be/dQw4w9WgXcQ"]) assert.equal(rr.youtubeVideo(link), "", String(link));
  const lulled = rr.alarmsFor("2026-12-14", rr.routineOf({ sleepAfter: [{ name: "Music", minutes: 15, sound: "lullaby", music: "youtu.be/dQw4w9WgXcQ" }] }), [], []).find(x => x.id === "sleepAfter0");
assert.deepEqual([lulled.prelude, lulled.sound, lulled.text, lulled.quiet, lulled.minutes], ["/player?v=dQw4w9WgXcQ&for=600", "voice", "", true, undefined]);
const made = rr.alarmsFor("2026-12-14", rr.routineOf({ wakeMusic: "youtu.be/dQw4w9WgXcQ" }), [], []);
  assert.deepEqual(made.filter(a => a.prelude).map(a => [a.id, a.prelude]), [["wake", "/player?v=dQw4w9WgXcQ"]]);
}

// ---- What the Goal Shepherd can see of the work for a goal (goalProgress), and what it says (goalCheckin) ----
{
  const key = "2026-12-14";
  const goal = { id: "g", name: "Thesis", slots: [], activity: [{ from: "2026-12-01", to: "2026-12-05" }, { from: "2026-12-08" }],
    worked: [{ day: "2026-12-12", minutes: 90 }, { day: "2026-12-20", minutes: 10 }, { day: "x", minutes: 5 }, { day: "2026-12-11", minutes: 0 }] };
  const tasks = [
    { id: "a", goal: "g", repeat: "once", title: "Later\nline two", due: "2026-12-20", done: false },
    { id: "b", goal: "g", repeat: "once", title: "Sooner", due: "2026-12-16", done: false },
    { id: "c", goal: "g", repeat: "once", title: "Undated", done: false },
    { id: "d", goal: "g", repeat: "once", title: "Done", done: true, doneOn: "2026-12-13" },
    { id: "e", goal: "g", repeat: "weekly", title: "Gym", places: [{ done: { "2026-12-07": true, "2026-12-21": true } }] },
    { id: "f", goal: "other", repeat: "once", title: "Not mine", done: true, doneOn: "2026-12-14" },
  ];
  const p = r.goalProgress(goal, tasks, key);
  assert.deepEqual([p.linked, p.total, p.done, p.minutes, p.last, p.age, p.idle], [5, 4, 1, 90, "2026-12-13", 6, 1]);
  assert.deepEqual([...p.days].sort(), ["2026-12-07", "2026-12-12", "2026-12-13"]); // nothing from after the day, nothing without minutes
  assert.deepEqual(p.pending, ["Sooner", "Later", "Undated"]); // soonest first, first line only, undated last
  // The age counts from the period that is still running; a goal with none has no age.
  assert.equal(r.goalProgress({ ...goal, activity: [{ from: "2026-12-01", to: "2026-12-05" }] }, [], key).age, null);
  assert.equal(r.goalProgress({ id: "x" }, [], key).idle, null);
  assert.equal(r.goalCheckin({ ...goal, slots: [{ day: 1, start: 0, end: 60 }] }, tasks, key, r.routineOf({}))?.kind, undefined); // active yesterday: fine
  const stuck = r.goalCheckin({ ...goal, slots: [{ day: 1, start: 0, end: 60 }] }, tasks, "2026-12-30", r.routineOf({}));
  assert.deepEqual([stuck.kind, stuck.text], ["stalled", "You haven't made progress on Thesis for 9 days. Please allocate time for it today."]);
  // The settings: 0 turns a kind off.
  assert.equal(r.goalCheckin({ ...goal, slots: [{ day: 1, start: 0, end: 60 }] }, tasks, "2026-12-30", r.routineOf({ goalStallDays: 0 })), null);
  assert.equal(r.goalCheckin({ ...goal, due: "2026-12-16" }, tasks, key, r.routineOf({ goalDueDays: 0 }))?.kind, "notime");
  assert.equal(r.goalCheckin({ ...goal, due: "2026-12-16" }, tasks, key, r.routineOf({}))?.text, "Thesis is due in 2 days. 1 of 4 tasks done. Set aside time for it now.");
  assert.equal(r.routineOf({}).goalCheckAt, "10:00");
  // A target: three times a week.
  const target = { id: "s", name: "Study", type: "Habit-forming", slots: [{ day: 2, start: 0, end: 60 }], activity: [{ from: "2026-12-01" }], target: { amount: 3, unit: "times", per: "week" } };
  assert.deepEqual([r.goalCheckin(target, [], key, r.routineOf({})).kind, r.goalGap(target)], ["plan", "Study: you want 3 times a week, but your calendar has 1 time this week. Please put the rest on the calendar."]);
  assert.equal(r.goalGap({ ...target, slots: [1, 2, 3].map(day => ({ day, start: 0, end: 60 })) }), null);
  // Only a habit-forming goal has a target, and one saved under "Health" is such a goal.
  for (const type of ["Work", "Study", "Personal", undefined]) assert.equal(r.goalTarget({ ...target, type }), null);
  assert.ok(r.goalTarget({ ...target, type: "Health" }));
  // A keeping-in-touch goal has one too, in times a week or a month only.
  const touch = (unit, per) => r.goalTarget({ type: "Keeping-in-touch", target: { amount: 2, unit, per } });
  assert.ok(touch("times", "week") && touch("times", "month"));
  assert.deepEqual([touch("times", "day"), touch("hours", "week")], [null, null]);
  // So does a goal of another type that is marked as recurrent.
  assert.ok(r.goalTarget({ ...target, type: "Work", recurrent: true }));
  assert.equal(r.goalTarget({ type: "Work", recurrent: true, target: { amount: 2, unit: "hours", per: "week" } }), null);
  assert.equal(r.goalTarget({ type: "Habit-forming", target: { amount: 1.5, unit: "times", per: "week" } }), null);
  assert.deepEqual(r.targetProgress(target), { value: 1, max: 3, text: "Target 3 times a week: 1 of 3 on the calendar" });
  assert.deepEqual(r.targetProgress({ ...target, target: { amount: 2.5, unit: "hours", per: "week" }, slots: [{ day: 1, start: 0, end: 90 }] }),
    { value: 90, max: 150, text: "Target 2.5 hours a week: 1.5 of 2.5 h on the calendar" });
  assert.deepEqual(r.targetProgress({ ...target, target: { amount: 1, unit: "hours", per: "day" }, slots: [{ day: 1, start: 0, end: 60 }, { day: 2, start: 0, end: 30 }] }),
    { value: 1, max: 7, text: "Target 1 hour a day: 1 of 7 days on the calendar" });
  assert.equal(r.targetProgress({ ...target, target: null }), null);
  assert.equal(r.goalGap({ ...target, target: { amount: 3, unit: "hours", per: "day" } }), "Study: you want 3 hours a day, but none of the 7 days have that on your calendar. Please put it on the calendar every day.");
  // A month is 52/12 weeks of the calendar.
  const monthly = (amount, unit, ...slots) => ({ ...target, target: { amount, unit, per: "month" }, slots });
  assert.equal(r.goalGap(monthly(4, "times", { day: 1, start: 0, end: 60 })), null);
  assert.equal(r.goalGap(monthly(5, "times", { day: 1, start: 0, end: 60 })), "Study: you want 5 times a month, but your calendar has 4 times a month. Please put the rest on the calendar.");
  assert.equal(r.goalGap(monthly(9, "hours", { day: 1, start: 0, end: 120 })).startsWith("Study: you want 9 hours a month, but your calendar has 8.7 hours a month."), true);
  assert.deepEqual(r.targetProgress(monthly(8, "times", { day: 1, start: 0, end: 60 })), { value: 4, max: 8, text: "Target 8 times a month: 4 of 8 on the calendar" });
  assert.equal(r.goalTarget({ type: "Habit-forming", target: { amount: 745, unit: "hours", per: "month" } }), null);
  // A goal with a day to finish by is asked after in 2 days, one without in 5.
  const slow = { id: "w", name: "Slow", slots: [{ day: 1, start: 0, end: 60 }], activity: [{ from: "2026-11-01" }], worked: [{ day: "2026-12-10", minutes: 30 }] };
  assert.equal(r.goalCheckin(slow, [], "2026-12-12", r.routineOf({})), null);
  assert.equal(r.goalCheckin({ ...slow, due: "2027-03-01" }, [], "2026-12-12", r.routineOf({}))?.kind, "stalled");
  assert.equal(r.goalCheckin({ ...slow, due: "2027-03-01" }, [], "2026-12-12", r.routineOf({ goalStallDaysTimed: 0 })), null);
  assert.equal(r.routineOf({}).goalStallDaysTimed, 2);
}
console.log("goal check-in tests passed");

// ---- Time on a goal's resources counts as work done (withContentTime) ----
{
  const goals = [{ id: "a", worked: [{ day: "2026-12-01", minutes: 20 }] }, { id: "b" }];
  const content = { days: { "2026-12-10": { a: 7 * 60000, b: 4 * 60000 + 59999 }, "2026-12-11": { a: 5 * 60000 }, bad: { a: 9e9 }, "2026-12-12": null } };
  const made = r.withContentTime(goals, content);
  assert.deepEqual(made[0].worked, [{ day: "2026-12-01", minutes: 20 }, { day: "2026-12-10", minutes: 7 }, { day: "2026-12-11", minutes: 5 }]);
  assert.equal(made[1], goals[1]); // under five minutes: nothing
  assert.equal(r.withContentTime(goals, undefined), goals);
  const both = r.withContentTime([{ id: "f" }], { days: { "2026-12-13": { f: 3 * 60000 } }, terminal: { "2026-12-13": { f: 3 * 60000 }, "2026-12-12": { f: 6 * 60000 } } });
  assert.deepEqual(both[0].worked.map(w => [w.day, w.minutes]).sort(), [["2026-12-12", 6], ["2026-12-13", 6]]); // terminals add to the same day
  assert.equal(r.goalProgress(made[0], [], "2026-12-14").last, "2026-12-11");
  assert.equal(goals[0].worked.length, 1); // the saved goal is not changed
}
console.log("content time tests passed");

// ---- A Shepherd that is switched off raises no alarms ----
{
  const goals = [{ id: "g", name: "Study", slots: [{ day: 1, start: 600, end: 660 }], activity: [{ from: "2026-12-01" }] }];
  const tasks = [{ id: "t", title: "Call", repeat: "once", done: false, places: [{ id: "p", date: "2026-12-14", time: "15:00", length: 30, moved: {}, done: {} }] }];
  const ids = off => r.alarmsFor("2026-12-14", r.routineOf(off), goals, tasks).map(a => a.id);
  const all = ids({});
  for (const [key, mine] of [["wakerShepherdOn", /^(wake|stage)/], ["sleepShepherdOn", /^(sleep|bed)/], ["taskShepherdOn", /^(event|evening) /], ["goalShepherdOn", /^g /]]) {
    assert.ok(all.some(id => mine.test(id)), key);
    assert.deepEqual(ids({ [key]: false }), all.filter(id => !mine.test(id)), key);
  }
  assert.equal(r.lockWindow(r.routineOf({ wakerShepherdOn: false }), 1), null);
}

// ---- Tasks ticked off mark time; the completion slider ----
{
  const key = "2026-12-14";
  const tasks = [
    { id: "a", goal: "g", repeat: "once", done: true, doneOn: "2026-12-13", places: [{ length: 45 }] },
    { id: "b", goal: "g", repeat: "once", done: false, places: [{ length: 500 }] },
    { id: "c", goal: "g", repeat: "weekly", places: [{ length: 30, done: { "2026-12-07": true, "2026-12-08": true, "2026-12-21": true }, moved: { "2026-12-08": { length: 60 } } }] },
  ];
  assert.equal(r.goalProgress({ id: "g" }, tasks, key).minutes, 135);
  const goal = { id: "g", name: "Thesis", completion: 40, completionOn: "2026-12-12" };
  const p = r.goalProgress(goal, [], key);
  assert.deepEqual([p.completion, p.last, p.idle], [40, "2026-12-12", 2]);
  assert.equal(r.goalProgress({ ...goal, completionOn: "2026-12-15" }, [], key).completion, null);
  assert.equal(r.goalRisk({ ...goal, due: "2026-12-30", estimate: 10, slots: [] }, [goal], [], key, r.routineOf({})).todo, 360);
}

// ---- The risk of a goal slipping its day to finish by (goalRisk) ----
{
  const routine = r.routineOf({});
  const goal = (slots, worked, more = {}) => ({ id: "a", name: "A", slots: slots.map(([day, start, end]) => ({ day, start, end })), activity: [{ from: "2026-12-01" }], due: "2026-12-30", estimate: 10,
    worked: worked ? [{ day: "2026-12-05", minutes: worked }] : [], ...more });
  const risk = (g, others = []) => r.goalRisk(g, [g, ...others], [], "2026-12-14", routine);
  const ok = risk(goal([[1, 0, 180], [3, 0, 180]], 300));
  assert.deepEqual([ok.status, ok.finish, ok.todo, ok.days, ok.planned, ok.pace, ok.reasons], ["ok", "2026-12-28", 300, 15, 900, 346, []]); // two days to spare
  assert.deepEqual(risk(goal([[1, 0, 60]], 300)).reasons, ["Only 3 hours are on your calendar before then, and 5 hours are still to do."]);
  assert.deepEqual(risk(goal([[1, 0, 180], [3, 0, 180]], 30)).reasons, ["At the pace you have worked so far (0 hours a day), you would do 0.6 hours by then, and 9.5 hours are still to do."]);
  const hog = { id: "hog", slots: [0, 1, 2, 3, 4, 5, 6].map(day => ({ day, start: 400, end: 1380 })) };
  assert(risk(goal([[1, 0, 180], [3, 0, 180]], 300), [hog]).reasons[0].startsWith("You have about"));
  assert.equal(risk(goal([[1, 0, 180]], 0, { due: "2026-12-15" })).reasons[0], "The day to finish it by, with 2 days to spare, has come, and 10 hours are still to do.");
  assert.deepEqual(risk(goal([], 0, { estimate: null })), { status: "unknown", reasons: [] });
  assert.equal(risk(goal([], 0, { due: "2028-01-01" })), null);
  assert.equal(risk(goal([], 0, { met: true })), null);
  assert.equal(risk(goal([], 700)).todo, 0);
}
// The popups of suggestions: some minutes after waking, and in the evening.
{
  const r = require("./static/routine-core.js"), routine = r.routineOf(null);
  assert.equal(r.popupSlot(routine, null, "2026-12-21", 5 * 60 + 44), null);
  assert.equal(r.popupSlot(routine, null, "2026-12-21", 5 * 60 + 45), "2026-12-21 morning");
  assert.equal(r.popupSlot(routine, { wake: 30, sleep: 0 }, "2026-12-21", 6 * 60), null);
  assert.equal(r.popupSlot(routine, null, "2026-12-20", 7 * 60), null); // a Sunday: up at 7
  assert.equal(r.popupSlot(routine, null, "2026-12-21", 20 * 60 + 30), "2026-12-21 evening");
}
console.log("risk tests passed");

// Each of these alerts can be turned off.
{
  const goals = [{ id: "g", name: "Gym", travelBefore: 30, slots: [{ day: 1, start: 600, end: 660 }] }];
  const ids = more => r.alarmsFor("2026-12-14", r.routineOf(more), goals, []).map(a => a.id);
  const has = (more, end) => ids(more).some(id => id.startsWith("g ") && id.endsWith(end));
  assert.deepEqual([has({}, "leave"), has({}, "start")], [true, true]);
  assert.deepEqual([has({ goalLeaveOn: false }, "leave"), has({ goalStartOn: false }, "start")], [false, false]);
}
