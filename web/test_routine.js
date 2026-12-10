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
  [["wake", 360], ["stage0", 360], ["stage1", 375], ["g 0 warn", 560], ["g 0 leave", 570], ["g 0 start", 600], ["sleepBefore0", 1305], ["bed", 1320], ["sleepAfter0", 1325]]);
assert.equal(r.alarmsFor("2026-12-15", routine, [goal], []).some(a => a.id.startsWith("g ")), false);
assert.equal(r.alarmsFor("2026-12-14", routine, [{ ...goal, inactive: true }], []).some(a => a.id.startsWith("g ")), false);
assert.equal(r.alarmsFor("2026-12-14", { ...routine, wakeSound: "none" }, [], []).some(a => a.id === "wake"), false);

// Nothing sounds during a meeting.
const meeting = { id: "m", title: "Team meeting", repeat: "once", length: 60, done: false,
  places: [{ id: "p", date: "2026-12-14", time: "09:00", length: 60, moved: {}, done: {} }] };
const quiet = r.alarmsFor("2026-12-14", routine, [goal], [meeting]);
// (the warning before the meeting itself comes just ahead of it, so it stays)
assert.deepEqual(quiet.map(a => a.id), ["wake", "stage0", "stage1", "event m 09:00", "event m 09:00 again", "g 0 start", "sleepBefore0", "bed", "sleepAfter0"]);
assert.equal(r.isMeeting({ title: "Buy milk" }), false);
assert.equal(r.isMeeting({ title: "Call", link: "https://zoom.us/j/1" }), true);
// An ordinary event does not silence anything, and has its own warning.
const milk = { ...meeting, title: "Buy milk\nfrom the shop" };
assert.equal(r.alarmsFor("2026-12-14", routine, [goal], [milk]).length, plain.length + 2);
const warned = r.alarmsFor("2026-12-14", routine, [], [milk]).find(a => a.id === "event m 09:00");
assert.deepEqual([warned.at, warned.text, warned.sound], [530, "Buy milk starts in 10 minutes", "voice"]);
// A second, closer warning, 5 minutes before by default; not twice at the same time.
assert.deepEqual(r.alarmsFor("2026-12-14", routine, [], [milk]).filter(a => a.id.startsWith("event ")).map(a => [a.id, a.at, a.text]),
  [["event m 09:00", 530, "Buy milk starts in 10 minutes"], ["event m 09:00 again", 535, "Buy milk starts in 5 minutes"]]);
assert.equal(r.alarmsFor("2026-12-14", { ...routine, eventWarnAgain: 10 }, [], [milk]).filter(a => a.id.startsWith("event ")).length, 1);
assert.deepEqual(r.alarmsFor("2026-12-14", { ...routine, eventWarnMinutes: 0 }, [], [milk]).filter(a => a.id.startsWith("event ")).map(a => a.id), ["event m 09:00 again"]);
const noEventWarn = id => !r.alarmsFor("2026-12-14", ...id).some(a => a.id.startsWith("event "));
assert(noEventWarn([{ ...routine, eventWarnMinutes: 0, eventWarnAgain: 0 }, [], [milk]]));
assert(noEventWarn([routine, [], [{ ...milk, done: true }]]));
assert(noEventWarn([routine, [], [{ ...milk, places: [{ ...milk.places[0], time: null }] }]]));
assert.equal(r.alarmsFor("2026-12-14", { ...routine, eventWarnMinutes: 15, eventWarnSound: "chime", eventWarnRepeat: true }, [], [milk])
  .find(a => a.id.startsWith("event ")).repeat, true);

// Which voice speaks: the one named; else the best in the user's language, never a novelty voice.
{
  const v = (name, lang, local = true) => ({ name, lang, local });
  const voices = [v("Fred", "en-US"), v("Zarvox", "en-US"), v("Daniel", "en-GB"), v("Samantha (Enhanced)", "en-US"), v("Google US English", "en-US", false), v("Thomas", "fr-FR")];
  assert.equal(r.pickVoice(voices, "Daniel", "en-US").name, "Daniel");            // the one named
  assert.equal(r.pickVoice(voices, "", "en-US").name, "Samantha (Enhanced)");      // best quality first
  assert.equal(r.pickVoice(voices, "Nobody", "en-US").name, "Samantha (Enhanced)"); // a name this browser lacks
  assert.equal(r.pickVoice(voices.filter(x => x.name !== "Samantha (Enhanced)"), "", "en-US").name, "Google US English");
  assert.equal(r.pickVoice([v("Fred", "en-US"), v("Daniel", "en-GB"), v("Alice", "it-IT")], "", "en-US").name, "Daniel"); // same language, not the robot
  assert.equal(r.pickVoice(voices, "", "fr-CA").name, "Thomas");                   // the user's language
  assert.equal(r.pickVoice([v("Fred", "en-US"), v("Zarvox", "en-US")], "", "en-US"), null); // only novelty voices: the default
  assert.equal(r.pickVoice(voices, "", "de-DE"), null);                            // none in the language
  assert.equal(r.pickVoice([], "", "en-US"), null);
  assert.equal(r.routineOf(null).voice, "");
  // A gentle alarm leans to soft voices; the quality tier still comes first.
  const soft = [v("Daniel", "en-GB"), v("Samantha", "en-US"), v("Alex", "en-US")];
  assert.equal(r.pickVoice(soft, "", "en-US", true).name, "Samantha");
  assert.equal(r.pickVoice([v("Daniel", "en-GB"), v("Tom (Premium)", "en-US")], "", "en-US", true).name, "Tom (Premium)");
  assert.deepEqual(r.SPEECH_STYLES.gentle, { rate: 0.85, pitch: 1.1 });
}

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

// Soft music is made of tones, and stops when asked.
{
  const made = [];
  const node = () => ({ connect: x => x, gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {}, cancelScheduledValues() {}, setTargetAtTime() {} }, frequency: {}, start() {}, stop() {} });
  const ctx = { currentTime: 0, destination: {}, createGain: () => { made.push("gain"); return node(); }, createOscillator: () => { made.push("osc"); return node(); } };
  const stop = r.playLullaby(ctx, 15);
  assert(made.includes("osc"));
  stop(); // clears its timer, so Node can exit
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
  assert.equal(r.lockWindow(mine, 1), null);
  assert.deepEqual(r.lockWindow({ ...mine, lockUntilReady: true }, 1), { from: 330, until: 405 });
  assert.equal(r.lockWindow({ ...mine, lockUntilReady: true }, 6), null);
}
console.log("routine tests passed");
