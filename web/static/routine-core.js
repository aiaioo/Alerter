// The daily routine behind the alarms: waking, getting ready, bed, and warnings
// before a goal's hours. A routine is { enabled, wake, bed, wakeSound, bedSound,
// warnSound, warnMinutes, eventWarnSound, eventWarnMinutes, eventWarnAgain, stages: [{ name, minutes, sound, say }], offDays, off,
// lockUntilReady }, times "HH:MM". The wake time and stages are for working days;
// "off" holds the same for holidays, which are the weekdays in "offDays" (0 is
// Sunday). With lockUntilReady, a browser extension allows only this site from
// waking until the stages are over, on working days.
// "say" is what the stage speaks; without it, the name and the minutes. An alarm
// "wakeSay" is what the wake-up alarm says, if not the kind default (wakeText).
// can also be set to repeat until it is turned off (wakeRepeat, bedRepeat, warnRepeat,
// eventWarnRepeat and a stage's "repeat"); the wake-up one does unless switched off.
// No page access, so test_routine.js can run it under Node. It uses the
// date helpers and dayPlan of plan-core.js, which the page loads first.

// How an alarm can sound: spoken, or a tone pattern (played by alarms.js).
const SOUNDS = [["voice", "Spoken voice"], ["chime", "Chime"], ["bell", "Bell"], ["alarm", "Alarm clock"], ["lullaby", "Soft music"], ["none", "Silent"]];

// How soon after waking an event is warned of at night: the user has to be ready for it (see alarmsFor).
const READY_AFTER_WAKING = 180; // minutes

const DEFAULT_ROUTINE = {
  // On unless switched off. The working-day morning is the one alerter.py has always
  // run: up at 5:30, then a stage every 15 minutes.
  enabled: true, offDays: [0, 6], lockUntilReady: true,
  // Events: warnings well ahead of one with free time before it, and the early afternoon's word of the evening's.
  eventEarlyMinutes: [480, 240, 120, 60], eveningFrom: "17:00", eveningNoticeAt: "13:00",
  // Goals: the Goal Shepherd's daily check-in (empty: none), its sound, how near a day to finish by is spoken of, how many days
  // without progress are spoken of (0: never; for a goal with a day to finish by, goalStallDaysTimed), and how long into a goal's hours it asks whether the user has started (0: never).
  goalCheckOn: false, goalLeaveOn: true, goalStartOn: true, wakeEventsOn: true, endOfDayOn: true, morningPopupAfter: 15, eveningPopupAt: "20:30", goalCheckAt: "10:00", goalCheckSound: "voice", goalDueDays: 7, goalStallDays: 5, goalStallDaysTimed: 2, goalStartMinutes: 10,
  off: {
    wake: "07:00", wakeSound: "voice", wakeRepeat: true,
    stages: [
      { name: "Brush your teeth", minutes: 10, sound: "voice", say: "Good morning. Brush your teeth." },
      { name: "Bathe", minutes: 20, sound: "voice", say: "Time to bathe." },
      { name: "Breakfast", minutes: 30, sound: "voice", say: "Time for a relaxed breakfast." },
    ],
  },
  wake: "05:30", wakeRepeat: true, bed: "22:30", wakeSound: "voice", bedSound: "voice", warnSound: "voice", warnMinutes: 30, warnAgain: 5, nightWarnMinutes: 60,
  eventWarnSound: "voice", eventWarnMinutes: 30, eventWarnAgain: 5,
  // The sleep routine. Getting ready for bed ends at the bed time (the first step repeats until
  // the user says they heard it, and then says "afterHeard" once); then going to bed, which takes
  // "bedMinutes" and says "bedSay" (named "bedName"); then the steps after, such as soft music for 15 minutes.
  // Everything after the first step is quiet: no popup, and nothing to answer, whatever is saved
  // in "repeat" for those steps.
  bedName: "Get into bed", bedSay: "Time for bed. Pull the covers over you, and turn off the lights.", bedMinutes: 5,
  sleepBefore: [
    { name: "Get ready for bed", minutes: 15, sound: "voice", repeat: true,
      say: "Time to get ready for bed. Put any devices that need charging on their chargers.", afterHeard: "You don't have to respond to the rest." },
  ],
  sleepAfter: [{ name: "Music", minutes: 15, sound: "lullaby", say: "Soft music to help you sleep." }],
  // The spoken voice, by name; empty is the best one the browser has (see pickVoice).
  voice: "",
  // How loud the chime, bell and alarm tones are, 10 to 100 (see toneLevel in playback-core.js).
  volume: 60,
  stages: [
    { name: "Brush", minutes: 15, sound: "voice", say: "It's time to go to work. Brush your teeth." },
    { name: "Breakfast", minutes: 15, sound: "voice", say: "Stop brushing your teeth now. Heat some water for your bath." },
    { name: "Bathe", minutes: 15, sound: "voice", say: "Finish your breakfast. Time to bathe." },
    { name: "Dress", minutes: 15, sound: "voice", say: "Time to get dressed and pack your bag for work." },
    { name: "Leave", minutes: 15, sound: "voice", say: "Time to leave for work!" },
  ],
};

// The saved routine with anything missing filled in.
const copyStages = stages => stages.map(s => ({ ...s }));
const routineOf = saved => ({
  ...DEFAULT_ROUTINE, ...(saved || {}),
  offDays: [...(saved?.offDays || DEFAULT_ROUTINE.offDays)],
  stages: copyStages(saved?.stages || DEFAULT_ROUTINE.stages),
  sleepBefore: copyStages(saved?.sleepBefore || DEFAULT_ROUTINE.sleepBefore),
  sleepAfter: copyStages(saved?.sleepAfter || DEFAULT_ROUTINE.sleepAfter),
  off: { ...DEFAULT_ROUTINE.off, ...(saved?.off || {}), stages: copyStages(saved?.off?.stages || DEFAULT_ROUTINE.off.stages) },
});

// The video of a YouTube link (a watch, youtu.be, shorts, live or embed address), or "" if it isn't one.
const youtubeVideo = text => String(text || "").trim()
  .match(/^(?:https?:\/\/)?(?:(?:www|m|music)\.)?(?:youtu\.be\/|youtube\.com\/(?:watch\?(?:[^#\s]*&)?v=|shorts\/|embed\/|live\/))([\w-]{11})(?![\w-])/i)?.[1] || "";

// The morning for a weekday (0 is Sunday): its wake time, sound and stages, and
// whether it is a working day or a holiday.
function profileOn(routine, weekday) {
  const off = routine.offDays.includes(weekday);
  const { wake, wakeSound, wakeRepeat, wakeSay, wakeMusic, stages } = off ? routine.off : routine;
  return { kind: off ? "off" : "work", wake, wakeSound, wakeRepeat, wakeSay, wakeMusic, stages };
}

// When each step of a morning starts and ends, in minutes, and when it is over.
function stageTimes(routine, weekday) {
  const { wake, stages, kind } = profileOn(routine, weekday);
  let at = timeMinutes(wake);
  const steps = stages.map(stage => ({ ...stage, start: at, end: at += Number(stage.minutes) || 0 }));
  return { kind, wake: timeMinutes(wake), steps, ready: at };
}

// Where the morning is at a time of day, given in seconds after midnight: before
// waking ("wait" seconds to go), in a step (its index, and "left" seconds), or over.
function morningState(routine, weekday, seconds) {
  const { wake, steps, ready } = stageTimes(routine, weekday);
  if (seconds < wake * 60) return { phase: "before", wait: wake * 60 - seconds };
  const index = steps.findIndex(step => seconds < step.end * 60);
  return index < 0 ? { phase: "after", ready } : { phase: "step", index, left: steps[index].end * 60 - seconds };
}

// The stretch of a working day when only this site is allowed, or null.
function lockWindow(routine, weekday) {
  if (!routine.enabled || !routine.lockUntilReady || routine.wakerShepherdOn === false) return null;
  const { kind, wake, ready } = stageTimes(routine, weekday);
  return kind === "work" ? { from: wake, until: ready } : null;
}

const timeMinutes = time => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));

// A time as it is spoken: "5:30".
const spokenTime = time => `${Number(time.slice(0, 2)) % 12 || 12}:${time.slice(3, 5)}`;
const stageText = stage => stage.say || `${stage.name}. ${stage.minutes} minutes.`;

// What wakes the user: their own words (wakeSay), or a kind, unhurried default.
const wakeText = (time, say) => say || `Good morning. It's ${spokenTime(time)}. Time to wake up, gently. There's no rush, but the day is waiting for you.`;

// The sleep routine laid out in minutes after midnight: the steps of getting ready for bed
// (ending as the user goes to bed), going to bed, and the steps after.
function sleepTimes(routine) {
  const bed = timeMinutes(routine.bed);
  const before = routine.sleepBefore || [], after = routine.sleepAfter || [];
  let at = bed - before.reduce((sum, s) => sum + (Number(s.minutes) || 0), 0);
  const getReady = before.map(stage => ({ ...stage, start: at, end: at += Number(stage.minutes) || 0 }));
  const goToBed = { start: bed, end: bed + (Number(routine.bedMinutes) || 0) };
  at = goToBed.end;
  const then = after.map(stage => ({ ...stage, start: at, end: at += Number(stage.minutes) || 0 }));
  return { getReady, goToBed, then, end: at };
}

// The minutes of sleep from a time of day ("from", minutes after midnight, the bed time if not
// given) until the next wake-up: this morning's if it is not yet time, else tomorrow's, which is
// a working day's or a holiday's. "weekday" is today's (0 is Sunday).
function sleepMinutes(routine, weekday, from = timeMinutes(routine.bed)) {
  const today = timeMinutes(profileOn(routine, weekday).wake);
  if (from < today) return today - from;
  return 1440 - from + timeMinutes(profileOn(routine, (weekday + 1) % 7).wake);
}

// The eight three-hour blocks of a day, and where sleep falls in them: [{ start, spans }], with
// each span as [from, to] minutes after midnight inside the block. Sleep begins at bed time
// and lasts until the next wake-up, so it can reach into the next morning's blocks, which are
// shown on the same day.
function sleepEighths(routine, weekday) {
  const bed = timeMinutes(routine.bed), end = bed + sleepMinutes(routine, weekday);
  return Array.from({ length: 8 }, (_, k) => {
    const start = k * 180, spans = [];
    for (const day of [0, 1440]) {
      const from = Math.max(bed, start + day), to = Math.min(end, start + 180 + day);
      if (to > from) spans.push([from - day, to - day]);
    }
    return { start, spans };
  });
}

// 450 minutes as "7 h 30 min".
const hoursText = minutes => `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ""}`;

// The minutes spent getting ready, from waking.
const readyMinutes = profile => profile.stages.reduce((sum, s) => sum + (Number(s.minutes) || 0), 0);

// Whether an event is a meeting: it has a link, a way of meeting or guests, or says so.
const isMeeting = task => !!(task.link || task.how || task.people?.length || /\bmeeting\b/i.test(task.title || ""));

// Whether an event gets the warnings far ahead (hours or days): any but a meeting does, and a
// meeting only at an unusual time: before 9:00, from 18:00, or on a day off.
const FAR_AHEAD = 240; // minutes: an early warning this long before an event, or longer, is a far one
const farWarned = (routine, task, key, time) => !isMeeting(task) || routine.offDays.includes(weekdayOf(key))
  || (!!time && (minutesOf(time) < 9 * 60 || minutesOf(time) >= 18 * 60));

// The stretches of a day, as { start, end } minutes, taken up by meetings.
function meetingTimes(tasks, key) {
  return dayPlan(tasks, key).filter(o => o.time && !o.done && isMeeting(o.task))
    .map(o => ({ start: minutesOf(o.time), end: minutesOf(o.time) + (o.length || 60), title: o.task.title }));
}

// A goal's travel to and from its hours, in minutes.
const travelOf = goal => ({ before: Number(goal.travelBefore) || 0, after: Number(goal.travelAfter) || 0 });

// Waking and going to bed can each be deferred, 30 minutes at a time, when their alarms sound.
// The deferrals are kept per day, in the "shifts" document:
//   { "2026-12-10": { wake: { by: 30, deferrals: [{ at: "05:30", by: 30 }], heard: "06:02" }, sleep: { ... } } }
// "by" is the minutes deferred in all, "at" the time of day each was asked for, and "heard" the time
// of day the alarm that finally started the flow was heard, when the user was up (or going to bed).
const DEFER_MINUTES = 30;
const DEFER_KINDS = { wake: "waking up", sleep: "going to bed" };

// A day's wake or bed time can also be moved for that day alone, by dragging its line on the Plan page:
//   { "2026-12-10": { moved: { wake: "06:15", sleep: "23:15" } } }
// The deferrals then count from the moved time, not the routine's own.
// The minutes deferred on a day: { wake, sleep }, and the times moved to, if any: { moved: { wake, sleep } }.
function shiftOf(shifts, key) {
  const day = shifts?.[key] || {};
  const by = kind => { const n = day[kind]?.by; return Number.isInteger(n) && n >= 0 && n <= 1440 ? n : 0; };
  const at = kind => { const t = day.moved?.[kind]; return typeof t === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(t) ? t : null; };
  const moved = { ...(at("wake") && { wake: at("wake") }), ...(at("sleep") && { sleep: at("sleep") }) };
  return { wake: by("wake"), sleep: by("sleep"), ...(Object.keys(moved).length && { moved }) };
}

// A time "HH:MM" put later by some minutes; it may pass 24:00, which no alarm sounds at.
const laterBy = (time, minutes) => { const m = timeMinutes(time) + minutes; return `${sleepPad2(Math.floor(m / 60))}:${sleepPad2(m % 60)}`; };
const sleepPad2 = n => String(n).padStart(2, "0");

// The routine with a weekday's wake time, and the bed time, put later by what was deferred: all
// that follows from them (the steps) comes later too.
function withShift(routine, weekday, shift) {
  if (!shift || (!shift.wake && !shift.sleep && !shift.moved)) return routine;
  const off = routine.offDays.includes(weekday);
  const wakeAt = shift.moved?.wake ?? (off ? routine.off.wake : routine.wake);
  const wake = shift.wake || shift.moved?.wake ? (off ? { off: { ...routine.off, wake: laterBy(wakeAt, shift.wake || 0) } } : { wake: laterBy(wakeAt, shift.wake || 0) }) : {};
  return { ...routine, ...wake, ...(shift.sleep || shift.moved?.sleep ? { bed: laterBy(shift.moved?.sleep ?? routine.bed, shift.sleep || 0) } : {}) };
}

// Which popup of suggestions the time has come for, as "YYYY-MM-DD morning" or "... evening"; null before the morning's.
// The morning's is some minutes after waking (as deferred that day), the evening's at a time of day.
function popupSlot(routine, shift, key, minute) {
  const weekday = weekdayOf(key);
  if (minute >= timeMinutes(routine.eveningPopupAt || DEFAULT_ROUTINE.eveningPopupAt)) return `${key} evening`;
  const wake = timeMinutes(profileOn(withShift(routine, weekday, shift), weekday).wake);
  return minute >= wake + routine.morningPopupAfter ? `${key} morning` : null;
}

// Whether waking, or going to bed, can be deferred 30 minutes more: not past midnight.
const canDefer = (routine, kind, shift) => kind === "wake" || timeMinutes(shift?.moved?.sleep ?? routine.bed) + (shift?.sleep || 0) + DEFER_MINUTES < 1440;

// ---- What the Goal Shepherd checks, as in web/alarms.py ----
// Once a day (goalCheckAt) it speaks of the goals that need a word, a few at a time: one with a day to finish
// by that is near (goalDueDays days, or just past), one with nothing listed or logged that would meet it, one
// with no hours given to it, and one with no progress for goalStallDays days. And goalStartMinutes after a goal's
// hours begin, it asks whether the user has started, if the goal's work is followed and nothing has been done for it that day.
// What is done for a goal is seen in the tasks and events put under it (their "goal" is the goal's id; a one-time one done
// shows on the day in its "doneOn", a repeating one on the days of its ticks) and in the goal's "worked" log: [{ day, minutes }].
// A goal that may slip the day to finish by is said to be at risk (goalRisk, which explains how it is worked out).
// A goal's "target" is what the user wants of it ("three times a week", "three hours a day"); the check-in asks for what the
// calendar lacks of it to be put there ("plan"). A goal put off is one the user has let slip: "slips" is [{ on, due, dueTime, was, wasTime }] (the new and old day to finish
// by), the check-ins mention how often, and the time to say nothing ("pausedUntil", a day) lets it rest; a put-off counts as
// the goal being looked at, so the days without progress count from it.
const GOAL_NUDGE_MAX = 3;   // the most goals spoken of in a day
const GOAL_NUDGE_GAP = 3;   // minutes from one to the next
const GOAL_EMPTY_DAYS = 2;  // days a goal may be active with nothing listed or logged
const GOAL_LATE_DAYS = 14;  // days after the day to finish by that a goal is still spoken of

const isDayText = value => {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number), at = new Date(Date.UTC(y, m - 1, d));
  return at.getUTCFullYear() === y && at.getUTCMonth() === m - 1 && at.getUTCDate() === d;
};
const isTimeText = value => typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
// A whole number of at least 0 from a saved value, or 0.
const wholeOf = value => { const n = Math.floor(Number(value)); return Number.isFinite(n) && n > 0 ? n : 0; };
const dayNumber = key => { const [y, m, d] = key.split("-").map(Number); return Date.UTC(y, m - 1, d) / 86400000; };
const dayGap = (a, b) => dayNumber(b) - dayNumber(a);
// Minutes as hours to a tenth, as text: 150 is "2.5", 120 is "2".
const hoursText1 = minutes => { const tenths = Math.floor((minutes * 10 + 30) / 60); return tenths % 10 === 0 ? `${tenths / 10}` : `${Math.floor(tenths / 10)}.${tenths % 10}`; };

// The goals with the days of time on their web resources ("content-days": { days: { day: { goal id: ms } }, terminal: the same for
// time in terminals }) added to their
// "worked" logs, a day counting if it comes to CONTENT_MIN minutes. The same goals if there are none.
const CONTENT_MIN = 5;
function withContentTime(goals, content) {
  const sources = [content?.days, content?.terminal].filter(d => d && typeof d === "object");
  if (!sources.length) return goals;
  return goals.map(goal => {
    const ms = {};
    for (const days of sources) for (const [day, per] of Object.entries(days)) if (isDayText(day) && per && typeof per === "object") ms[day] = (ms[day] || 0) + wholeOf(per[goal.id]);
    const extra = Object.entries(ms).filter(([, n]) => Math.floor(n / 60000) >= CONTENT_MIN).map(([day, n]) => ({ day, minutes: Math.floor(n / 60000) }));
    return extra.length ? { ...goal, worked: [...(Array.isArray(goal.worked) ? goal.worked : []), ...extra] } : goal;
  });
}

// What the user wants of a goal, from its "target": { amount, unit: "times" | "hours", per: "day" | "week" | "month" }, such as three times
// a week, three hours a day or two times a month; or null. The calendar is one week that repeats, so a month of it is 52/12 weeks.
// A habit-forming goal ("Health" is what such goals were saved as before) has one. So do a keeping-in-touch goal and a goal of any
// other type marked as recurrent ("recurrent": true), only as times a week or a month. What a goal has saved that it does not take
// is left there, and counts again if it does.
const TARGET_MAX = { day: 24, week: 168, month: 744 };
// The units and periods allowed in a goal's target, or null if it takes no target.
const isHabitType = goal => goal.type === "Habit-forming" || goal.type === "Health";
const targetChoices = goal => isHabitType(goal) ? { units: ["times", "hours"], pers: ["week", "day", "month"] }
  : goal.type === "Keeping-in-touch" || goal.recurrent === true ? { units: ["times"], pers: ["week", "month"] } : null;
const takesTarget = goal => !!targetChoices(goal);
function goalTarget(goal) {
  const allowed = targetChoices(goal), t = goal.target;
  if (!allowed || !t || typeof t !== "object" || !allowed.units.includes(t.unit) || !allowed.pers.includes(t.per)) return null;
  if (typeof t.amount !== "number" || !(t.amount > 0 && t.amount <= TARGET_MAX[t.per])) return null;
  if (t.unit === "times" && !Number.isInteger(t.amount)) return null;
  return { amount: t.amount, unit: t.unit, per: t.per };
}
const hoursSaid = text => `${text} ${text === "1" ? "hour" : "hours"}`;

// What the goal's hours on the calendar of the week (its slots) lack of its target, said as a sentence that asks for the rest to be
// put there; null if the calendar has what the user wants, or there is no target.
function goalGap(goal) {
  const t = goalTarget(goal);
  if (!t) return null;
  const slots = (Array.isArray(goal.slots) ? goal.slots : []).filter(s => s && typeof s === "object" && (s.end || 0) > (s.start || 0));
  const times = t.unit === "times";
  const need = times ? t.amount : Math.floor(t.amount * 60 + 0.5);
  const haveOf = ss => times ? ss.length : ss.reduce((sum, s) => sum + s.end - s.start, 0);
  const amount = `${t.amount}`;
  const wanted = `${times ? (t.amount === 1 ? "once" : `${amount} times`) : hoursSaid(amount)} a ${t.per}`;
  const name = goal.name || "A goal";
  if (t.per === "week" || t.per === "month") {
    const have = t.per === "month" ? Math.floor(haveOf(slots) * 52 / 12) : haveOf(slots);
    if (have >= need) return null;
    const said = have === 0 ? "nothing" : times ? `${have} time${have === 1 ? "" : "s"}` : hoursSaid(hoursText1(have));
    return `${name}: you want ${wanted}, but your calendar has ${said} ${t.per === "month" ? "a month" : "this week"}. ${have === 0 ? "Please put it on the calendar." : "Please put the rest on the calendar."}`;
  }
  const good = [0, 1, 2, 3, 4, 5, 6].filter(d => haveOf(slots.filter(s => s.day === d)) >= need).length;
  if (good === 7) return null;
  if (good === 0) return `${name}: you want ${wanted}, but none of the 7 days have that on your calendar. Please put it on the calendar every day.`;
  return `${name}: you want ${wanted}, but only ${good} of 7 days have that on your calendar. Please fill in the other days.`;
}

// How far the calendar is towards the goal's target: { value, max, text }, such as 1 of 3 times, 1.5 of 2.5 hours, or 4 of 7 days; null if
// there is no target.
function targetProgress(goal) {
  const t = goalTarget(goal);
  if (!t) return null;
  const slots = (Array.isArray(goal.slots) ? goal.slots : []).filter(s => s && typeof s === "object" && (s.end || 0) > (s.start || 0));
  const times = t.unit === "times";
  const need = times ? t.amount : Math.floor(t.amount * 60 + 0.5);
  const haveOf = ss => times ? ss.length : ss.reduce((sum, s) => sum + s.end - s.start, 0);
  const wanted = `${times ? (t.amount === 1 ? "once" : `${t.amount} times`) : hoursSaid(`${t.amount}`)} a ${t.per}`;
  if (t.per === "week" || t.per === "month") {
    const have = t.per === "month" ? Math.floor(haveOf(slots) * 52 / 12) : haveOf(slots);
    return { value: Math.min(have, need), max: need, text: `Target ${wanted}: ${times ? `${have} of ${t.amount}` : `${hoursText1(have)} of ${t.amount} h`} on the calendar` };
  }
  const good = [0, 1, 2, 3, 4, 5, 6].filter(d => haveOf(slots.filter(s => s.day === d)) >= need).length;
  return { value: good, max: 7, text: `Target ${wanted}: ${good} of 7 days on the calendar` };
}

const RISK_BUFFER_DAYS = 2;  // the work should be done this many days before the day to finish by
const RISK_MAX_DAYS = 366;   // a day to finish by further off than this is not looked at

// The minutes of a weekday between being ready (after waking and the getting-ready steps) and bed time.
const wakingMinutes = (routine, weekday) => Math.max(0, timeMinutes(routine.bed) - stageTimes(routine, weekday).ready);

// Whether a goal with a day to finish by and an estimate may slip it, worked out so that it can be explained. The work is to be done
// RISK_BUFFER_DAYS days before the day to finish by (finish), so the days that count are today to then (days). What is still to do (todo)
// is the estimate less the time logged for the goal. The goal is at risk if any of three things falls short of that:
//   1. the hours it has on the calendar in those days (its weekly hours, each week) (planned);
//   2. the hours it would get at the pace it has had so far (the time logged over the days it has been active, if three or more) (pace);
//   3. the free waking time in those days, which is waking time (from being ready to bed time) less the hours of the other goals and the
//      timed events (free).
// Gives { status: "risk" | "ok" | "unknown", finish, todo, days, planned, pace, free, reasons } (the numbers in minutes), or null with no day
// to finish by, or one too far off, or the goal met or inactive. "unknown" is for a goal with no estimate. As goal_risk in web/alarms.py.
function goalRisk(goal, goals, tasks, key, routine, progress, cache = {}) {
  const due = goal.due;
  if (goal.met || goal.inactive || !isDayText(due)) return null;
  const estimate = goal.estimate;
  if (typeof estimate !== "number" || !(estimate > 0)) return { status: "unknown", reasons: [] };
  const p = progress || goalProgress(goal, tasks, key);
  // How complete the user says it is counts over the time seen.
  const spent = p.completion === null ? p.minutes : Math.floor(estimate * 60 * p.completion / 100 + 0.5);
  const todo = Math.max(0, Math.floor(estimate * 60 + 0.5) - spent);
  const finish = addDays(due, -RISK_BUFFER_DAYS);
  const n = dayGap(key, finish) + 1;
  const result = { status: "ok", finish, todo, days: Math.max(0, n), planned: null, pace: null, free: null, reasons: [] };
  if (n > RISK_MAX_DAYS) return null;
  const hours = m => hoursSaid(hoursText1(m));
  if (todo === 0) return result;
  if (n <= 0) return { ...result, status: "risk", reasons: [`The day to finish it by, with ${RISK_BUFFER_DAYS} days to spare, has come, and ${hours(todo)} are still to do.`] };
  const days = Array.from({ length: n }, (_, i) => addDays(key, i));
  const slots = (Array.isArray(goal.slots) ? goal.slots : []).filter(s => s && typeof s === "object" && (s.end || 0) > (s.start || 0));
  const planned = days.reduce((sum, d) => sum + slots.filter(s => s.day === weekdayOf(d)).reduce((t, s) => t + s.end - s.start, 0), 0);
  const reasons = [];
  if (planned < todo) reasons.push(`Only ${hours(planned)} are on your calendar before then, and ${hours(todo)} are still to do.`);
  let pace = null;
  if (p.age !== null && p.age >= 3) {
    pace = Math.floor(spent * n / p.age);
    if (pace < todo) reasons.push(`At the pace you have worked so far (${hours(Math.floor(spent / p.age))} a day), you would do ${hours(pace)} by then, and ${hours(todo)} are still to do.`);
  }
  const mine = goal.id;
  const others = (goals || []).filter(g => g.id !== mine && !g.met && !g.inactive);
  const own = (tasks || []).some(t => t.goal === mine);
  let free = 0;
  for (const d of days) {
    const slot = `${own ? mine : ""} ${d}`;
    if (!(slot in cache)) cache[slot] = dayPlan((tasks || []).filter(t => !own || t.goal !== mine), d).filter(o => o.time && !o.done).reduce((sum, o) => sum + (o.length || 60), 0);
    const weekday = weekdayOf(d);
    const busy = others.reduce((sum, g) => sum + (Array.isArray(g.slots) ? g.slots : []).filter(s => s && s.day === weekday && (s.end || 0) > (s.start || 0)).reduce((t, s) => t + s.end - s.start, 0), 0);
    free += Math.max(0, wakingMinutes(routine, weekday) - busy - cache[slot]);
  }
  if (free < todo) reasons.push(`You have about ${hours(free)} of free waking time before then, and ${hours(todo)} are still to do.`);
  return { ...result, status: reasons.length ? "risk" : "ok", planned, pace, free, reasons };
}

// The minutes of the tasks and events ticked off by day "key", as [day, minutes]: a task marks time on its goal by its length.
function taskTimes(mine, key) {
  const found = [];
  const add = (day, length) => { if (isDayText(day) && day <= key && wholeOf(length)) found.push([day, wholeOf(length)]); };
  for (const t of mine) {
    const places = t.places || [];
    if ((t.repeat || "once") === "once") { if (t.done) for (const p of places) add(t.doneOn, p.length); }
    else for (const p of places) for (const orig of Object.keys(p.done || {})) add(orig, p.moved?.[orig]?.length ?? p.length);
  }
  return found;
}

// How complete the user has said the goal is (dragged on its slider), in percent, as of day "key"; null if not said.
const completionOf = (goal, key) => typeof goal.completion === "number" && goal.completion >= 0 && goal.completion <= 100
  && isDayText(goal.completionOn) && goal.completionOn <= key ? Math.round(goal.completion) : null;

// What can be seen of the work for a goal by day "key": its one-time tasks and events (total, done), the minutes logged or ticked off, how complete it is said to be, the
// days something was done (days), the last of them, the days since then, or since the goal became active if there is none
// (idle), the goal's age in days (null if not known), and the tasks still to do, soonest first (pending).
function goalProgress(goal, tasks, key) {
  const mine = (tasks || []).filter(t => t.goal === goal.id);
  const once = mine.filter(t => (t.repeat || "once") === "once");
  const worked = (Array.isArray(goal.worked) ? goal.worked : []).filter(w => w && typeof w === "object" && isDayText(w.day) && w.day <= key && wholeOf(w.minutes) > 0);
  const ticked = taskTimes(mine, key);
  const completion = completionOf(goal, key);
  const days = new Set([...worked.map(w => w.day), ...(completion ? [goal.completionOn] : []),
    ...once.filter(t => t.done && isDayText(t.doneOn) && t.doneOn <= key).map(t => t.doneOn),
    ...mine.filter(t => (t.repeat || "once") !== "once").flatMap(t => (t.places || []).flatMap(p => Object.keys(p.done || {}))).filter(d => isDayText(d) && d <= key)]);
  const periods = Array.isArray(goal.activity) ? goal.activity : [];
  const period = periods.length && periods[periods.length - 1] && typeof periods[periods.length - 1] === "object" ? periods[periods.length - 1] : {};
  const since = isDayText(period.from) && !period.to ? period.from : null;
  const last = days.size ? [...days].sort().pop() : null;
  const slips = (Array.isArray(goal.slips) ? goal.slips : []).filter(x => x && typeof x === "object" && isDayText(x.on) && x.on <= key).map(x => x.on);
  const seen = [last, since, slips.length ? [...slips].sort().pop() : null].filter(Boolean).sort().pop() || null;
  const paused = isDayText(goal.pausedUntil) && key < goal.pausedUntil;
  const pending = once.filter(t => !t.done).map((t, i) => ({ t, i }))
    .sort((a, b) => (isDayText(a.t.due) ? a.t.due : "9999-99-99").localeCompare(isDayText(b.t.due) ? b.t.due : "9999-99-99") || a.i - b.i).map(x => x.t);
  return { linked: mine.length, total: once.length, done: once.filter(t => t.done).length,
    minutes: worked.reduce((sum, w) => sum + wholeOf(w.minutes), 0) + ticked.reduce((sum, [, minutes]) => sum + minutes, 0), completion, days, last,
    age: since ? Math.max(0, dayGap(since, key)) : null,
    idle: seen ? Math.max(0, dayGap(seen, key)) : null, slips: slips.length, paused,
    pending: pending.map(t => String(t.title || "A task").split("\n")[0].slice(0, 60)) };
}

function progressText(p, goal) {
  if (p.completion !== null) return `${p.completion}% complete.`;
  if (p.total) return `${p.done} of ${p.total} task${p.total === 1 ? "" : "s"} done.`;
  if (p.minutes) {
    const hours = hoursText1(p.minutes);
    const estimate = goal.estimate;
    if (typeof estimate === "number" && Number.isFinite(estimate) && estimate > 0) return `${hours} of ${estimate} hours logged.`;
    return `${hours} ${hours === "1" ? "hour" : "hours"} logged.`;
  }
  return "No progress is recorded yet.";
}

// What the Goal Shepherd says of a goal on day "key": { kind, left, text }, or null. The kinds, most pressing first:
// "due", "plan" (less on the calendar than its target), "empty" (nothing seen that would meet it), "notime" (no hours given to it) and "stalled".
function goalCheckin(goal, tasks, key, routine, progress, goals, cache) {
  const p = progress || goalProgress(goal, tasks, key);
  if (p.paused) return null;
  const name = goal.name || "A goal";
  const notime = !(goal.slots || []).some(s => (s.end || 0) > (s.start || 0));
  const empty = p.age !== null && p.age >= GOAL_EMPTY_DAYS && p.linked === 0 && p.days.size === 0;
  const near = wholeOf(routine.goalDueDays);
  const left = near && isDayText(goal.due) ? dayGap(key, goal.due) : null;
  const risk = goalRisk(goal, goals || [goal], tasks, key, routine, p, cache);
  const risky = !!risk && risk.status === "risk";
  if (left !== null && left >= -GOAL_LATE_DAYS && left <= near) {
    const when = left < 0 ? (left === -1 ? "was due yesterday" : `was due ${-left} days ago`) : `is due ${left === 0 ? "today" : left === 1 ? "tomorrow" : `in ${left} days`}`;
    let text = `${name} ${when}. ${progressText(p, goal)}`;
    if (p.slips) text += p.slips === 1 ? " It has been put off once." : ` It has been put off ${p.slips} times.`;
    if (risky) text += " It is at risk of missing its deadline.";
    if (p.total && p.done === p.total) text += " Everything listed is done. Mark the goal as met if it is finished.";
    else if (notime) text += " Set aside time for it now.";
    else if (empty) text += " List the tasks still to do, one at a time.";
    return { kind: "due", left, text };
  }
  if (risky) return { kind: "risk", left: 0, text: `${name} is at risk of missing its deadline. ${risk.reasons.join(" ")} Please put more time on the calendar, or move the deadline.` };
  const gap = goalGap(goal);
  if (gap && p.age !== null && p.age >= 1) return { kind: "plan", left: 0, text: gap };
  if (empty) return { kind: "empty", left: 0, text: `I can't see anything you're doing to meet ${name}. List the tasks that would meet it, one at a time. What is the first one?${notime ? " Then give it some hours." : ""}` };
  if (notime && p.age !== null && p.age >= 1) return { kind: "notime", left: 0, text: `You haven't set aside any time for ${name}. Please allocate time for it.` };
  // A goal with a day to finish by is asked after sooner (goalStallDaysTimed).
  const stall = wholeOf(routine[isDayText(goal.due) ? "goalStallDaysTimed" : "goalStallDays"]);
  if (stall && !notime && p.idle !== null && p.idle >= stall) {
    return { kind: "stalled", left: 0, text: p.last ? `You haven't made progress on ${name} for ${p.idle} days. Please allocate time for it today.`
      : `You haven't made any progress on ${name} yet. Please allocate time for it today.` };
  }
  return null;
}

// The goals to speak of on day "key", at most GOAL_NUDGE_MAX, as { goal, kind, text }: those due soonest, then those with nothing
// listed, with no hours, and with no progress. Of the last three, which of them come first turns with the day, so that every goal has its turn.
function goalCheckins(goals, tasks, key, routine) {
  const cache = {};
  const found = (goals || []).filter(g => !g.met && !g.inactive).map(goal => ({ goal, ...goalCheckin(goal, tasks, key, routine, undefined, goals, cache) })).filter(f => f.kind);
  const due = found.filter(f => f.kind === "due").sort((a, b) => a.left - b.left);
  let rest = found.filter(f => f.kind !== "due");
  if (rest.length) { const turn = dayNumber(key) % rest.length; rest = [...rest.slice(turn), ...rest.slice(0, turn)]; }
  const rank = { risk: 0, plan: 1, empty: 2, notime: 3, stalled: 4 };
  rest.sort((a, b) => rank[a.kind] - rank[b.kind]);
  return [...due, ...rest].slice(0, GOAL_NUDGE_MAX).map(({ goal, kind, text }) => ({ goal, kind, text }));
}

// Which Shepherd an alarm is of, by its id: the routine's key that says whether that Shepherd is on (unless false, it is).
// The Waker's wake-up and steps, the Sleep Shepherd's bed time and its steps, the Task Shepherd's warnings of events, and
// the Goal Shepherd's everything else.
const shepherdOf = id => /^(wake(\+\d+)?$|stage\d)/.test(id) ? "wakerShepherdOn" : /^(sleepBefore\d|sleepAfter\d|bed(\+\d+)?$)/.test(id) ? "sleepShepherdOn"
  : /^(event|evening) /.test(id) ? "taskShepherdOn" : "goalShepherdOn";

// Every alarm for one day, in order: { id, at (minutes), text, sound }. Alarms
// that fall inside a meeting are left out. "shift" is what was deferred that day (shiftOf): the
// wake-up and its steps, or the bed time and its steps, come that much later and their ids end
// "+30", so that they sound afresh. The first alarm of each says that it can be deferred ("defer").
// "nextGoals" are the goals as they stand the next day (goalsForAlarms), for what that morning holds.
function alarmsFor(key, routine, goals, tasks, shift, nextGoals = goals) {
  if (!routine?.enabled) return [];
  const list = [];
  const add = (id, at, text, sound, repeat, style, extra = {}) => { if (at >= 0 && at < 1440 && sound !== "none") list.push({ id, at, text, sound, repeat: !!repeat, ...(style ? { style } : {}), ...extra }); };
  const day = weekdayOf(key);
  const saved = routine; // tomorrow's wake-up is not what today's deferral put later
  routine = withShift(routine, day, shift);
  const wakeTag = shift?.wake ? `+${shift.wake}` : "", bedTag = shift?.sleep ? `+${shift.sleep}` : "";
  const morning = profileOn(routine, day);
  const wake = timeMinutes(morning.wake);
  // Once the wake-up is heard (and not deferred), it tells the day's events: all the timed ones not done.
  const todays = dayPlan(tasks, key).filter(o => o.time && !o.done).sort((a, b) => minutesOf(a.time) - minutesOf(b.time))
    .map(o => `${(o.task.title || "An event").split("\n")[0].slice(0, 60)} at ${o.time}`);
  const eventsToday = routine.wakeEventsOn && todays.length ? { afterHeard: `Today you have ${todays.length === 1 ? "one event" : `${todays.length} events`}: ${todays.join(", ")}.` } : {};
  // With music, the wake-up (and what else of the morning is due with it) sounds once the song has played (see PRELUDE in playback-core.js).
  const video = youtubeVideo(morning.wakeMusic);
  add(`wake${wakeTag}`, wake, wakeText(morning.wake, morning.wakeSay), morning.wakeSound, morning.wakeRepeat, "gentle", { defer: "wake", ...eventsToday, ...(video ? { prelude: `/player?v=${video}` } : {}) });
  let at = wake;
  morning.stages.forEach((stage, i) => {
    add(`stage${i}${wakeTag}`, at, stageText(stage), stage.sound, stage.repeat);
    at += Number(stage.minutes) || 0;
  });
  // The sleep routine: only the first step asks for an answer; the rest are quiet.
  const sleep = sleepTimes(routine);
  sleep.getReady.forEach((stage, i) => add(`sleepBefore${i}${bedTag}`, stage.start, stageText(stage), stage.sound, i === 0 && stage.repeat, undefined, i === 0 ? {
    defer: "sleep", ...(stage.afterHeard ? { afterHeard: stage.afterHeard } : {}) } : { quiet: true }));
  add(`bed${bedTag}`, sleep.goToBed.start, routine.bedSay || "Time to get into bed", routine.bedSound, false, undefined, { quiet: true });
  // Soft music may be a YouTube video instead of the tune: it is the alarm's "prelude", for the step's minutes (10 at
  // most), with nothing said after it, so that any browser extension that plays preludes plays it too.
  sleep.then.forEach((stage, i) => {
    const lull = stage.sound === "lullaby", video = lull ? youtubeVideo(stage.music) : "", seconds = Math.min((Number(stage.minutes) || 0) * 60, 600);
    add(`sleepAfter${i}${bedTag}`, stage.start, video ? "" : stageText(stage), video ? "voice" : stage.sound, false, undefined,
      { quiet: true, ...(video ? { prelude: `/player?v=${video}&for=${seconds}` } : lull ? { minutes: Number(stage.minutes) || 0 } : {}) });
  });
  const warn = Number(routine.warnMinutes) || 0, warnAgain = Number(routine.warnAgain) || 0;
  const began = wholeOf(routine.goalStartMinutes);
  for (const goal of goals.filter(g => !g.met && !g.inactive)) {
    const progress = began ? goalProgress(goal, tasks, key) : null;
    // Only for a goal whose work is followed: something is put under it, or logged for it.
    const tracked = !!progress && (progress.linked > 0 || progress.days.size > 0) && !progress.paused;
    const todays = goal.slots.filter(s => s.day === day);
    const firstStart = Math.min(...todays.map(s => s.start));
    todays.forEach((s, i) => {
      // "Once a day" (the default): only the first stretch of the day needs leaving for.
      const before = goal.travelOnce !== false && s.start !== firstStart ? 0 : travelOf(goal).before;
      // "delay" names the goal's start: the popups' "Delay next goal" puts back that goal, which the goal under way then goes on for.
      const DELAYABLE = { delay: `goal@${s.start}` };
      // The start is in the id, so that a goal moved to another time (on the Plan page) sounds afresh and
      // isn't taken for one already heard at its old time.
      const id = `${goal.id} ${i}@${s.start}`;
      if (warn) add(`${id} warn`, s.start - before - warn, `${goal.name} ${before ? "needs you to leave" : "starts"} in ${warn} minutes`, routine.warnSound, routine.warnRepeat, undefined, DELAYABLE);
      if (warnAgain && warnAgain !== warn) add(`${id} again`, s.start - before - warnAgain, `${goal.name} ${before ? "needs you to leave" : "starts"} in ${warnAgain} minutes`, routine.warnSound, routine.warnRepeat, undefined, DELAYABLE);
      if (before && routine.goalLeaveOn) add(`${id} leave`, s.start - before, `Leave now for ${goal.name}. Travel takes ${before} minutes.`, routine.warnSound, routine.warnRepeat, undefined, DELAYABLE);
      if (routine.goalStartOn) add(`${id} start`, s.start, `Time to start ${goal.name}`, routine.warnSound, routine.warnRepeat, undefined, DELAYABLE);
      // Some minutes into the hours: has anything been done for the goal today? If not, it says where to begin.
      if (tracked && !progress.days.has(key) && s.end - s.start > 2 * began) {
        const first = progress.pending[0];
        add(`${id} begin`, s.start + began, `Have you started ${goal.name}? ${first ? `Start with ${first}.` : "Begin with the first small step."}`, routine.goalCheckSound, false);
      }
    });
  }
  // Every one of them is said. Something scheduled in the night, past bed time, or an event soon after waking (within READY_AFTER_WAKING,
  // for which the user has to be ready): an hour before bed (nightWarnMinutes), one alarm says what, so that
  // the user can set an alarm to wake up for it. Tonight's things from bed time to midnight, and tomorrow's
  // before the wake-up and the events just after it (a bed time after midnight has today's, from then until
  // waking and just after).
  const nightWarn = Number(routine.nightWarnMinutes) || 0;
  if (nightWarn) {
    const bedAt = sleep.goToBed.start, tomorrow = addDays(key, 1);
    const thingsOn = (dayKey, dayGoals) => [
      ...dayGoals.filter(g => !g.met && !g.inactive).flatMap(g => g.slots.filter(s => s.day === weekdayOf(dayKey)).map(s => ({ at: s.start, title: g.name }))),
      ...dayPlan(tasks, dayKey).filter(o => o.time && !o.done).map(o => ({ at: minutesOf(o.time), event: true, title: (o.task.title || "An event").split("\n")[0].slice(0, 60) })),
    ];
    // In the sleeping hours up to "until", or an event within READY_AFTER_WAKING of "until" (the wake-up).
    const asleepOrSoon = (t, until) => t.at < until || (t.event && t.at < until + READY_AFTER_WAKING);
    const night = bedAt >= 720
      ? [...thingsOn(key, goals).filter(t => t.at >= bedAt).map(t => ({ ...t, next: 0 })),
         ...thingsOn(tomorrow, nextGoals).filter(t => asleepOrSoon(t, timeMinutes(profileOn(saved, weekdayOf(tomorrow)).wake)))
           .map(t => ({ ...t, next: 1, soon: t.at >= timeMinutes(profileOn(saved, weekdayOf(tomorrow)).wake) }))]
      : thingsOn(key, goals).filter(t => t.at >= bedAt && asleepOrSoon(t, wake)).map(t => ({ ...t, next: 0, soon: t.at >= wake }));
    night.sort((a, b) => a.next - b.next || a.at - b.at);
    if (night.length) {
      const clock = m => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
      const said = night.map(t => `${t.title} at ${clock(t.at)}${t.soon ? " soon after you wake" : t.next ? " after midnight" : ""}`).join(", ");
      add(`night ${night.map(t => `${t.next}:${t.at}`).join(",")}`, bedAt - nightWarn,
        `You have ${said}${night.some(t => t.soon) ? "" : " scheduled in your sleeping hours"}. Set an alarm to wake up in time.`, routine.bedSound, false);
    }
  }
  // An event with a long free stretch before it is also warned of well ahead ("eventEarlyMinutes"): each of
  // these only if more than that long is free, since waking and since the end of every earlier event.
  const dayEvents = dayPlan(tasks, key).filter(o => o.time).map(o => ({ start: minutesOf(o.time), end: minutesOf(o.time) + (o.length || 60) }));
  // A warning before each timed event that is not done, from the calendar.
  // The first, and then a closer one ("eventWarnAgain"), unless it is the same time.
  const eventWarn = Number(routine.eventWarnMinutes) || 0, eventAgain = Number(routine.eventWarnAgain) || 0;
  for (const o of dayPlan(tasks, key)) {
    if (!o.time || o.done) continue;
    const title = (o.task.title || "An event").split("\n")[0].slice(0, 60);
    const start = minutesOf(o.time);
    const gap = start - Math.max(wake, ...dayEvents.filter(e => e.start < start).map(e => e.end));
    for (const ahead of routine.eventEarlyMinutes || []) {
      if (gap <= ahead || ahead === eventWarn || ahead === eventAgain) continue;
      if (ahead >= FAR_AHEAD && !farWarned(routine, o.task, key, o.time)) continue;
      const said = ahead === 60 ? "1 hour" : ahead % 60 === 0 ? `${ahead / 60} hours` : `${ahead} minutes`;
      add(`event ${o.task.id} ${o.time} ahead${ahead}`, start - ahead, `${title} starts in ${said}`, routine.eventWarnSound, routine.eventWarnRepeat);
    }
    if (eventWarn) add(`event ${o.task.id} ${o.time}`, minutesOf(o.time) - eventWarn, `${title} starts in ${eventWarn} minutes`, routine.eventWarnSound, routine.eventWarnRepeat);
    if (eventAgain && eventAgain !== eventWarn) add(`event ${o.task.id} ${o.time} again`, minutesOf(o.time) - eventAgain, `${title} starts in ${eventAgain} minutes`, routine.eventWarnSound, routine.eventWarnRepeat);
  }
  const busy = meetingTimes(tasks, key);
  // Early in the afternoon ("eveningNoticeAt"), one alarm tells of the evening's events (from "eveningFrom").
  // A meeting then only puts it off until the meeting is over.
  if (routine.eveningNoticeAt && routine.eveningFrom) {
    let notice = timeMinutes(routine.eveningNoticeAt);
    for (const m of [...busy].sort((a, b) => a.start - b.start || a.end - b.end)) if (m.start <= notice && notice < m.end) notice = m.end;
    const evening = dayPlan(tasks, key).filter(o => o.time && !o.done && minutesOf(o.time) >= timeMinutes(routine.eveningFrom) && minutesOf(o.time) > notice)
      .sort((a, b) => minutesOf(a.time) - minutesOf(b.time));
    if (evening.length) {
      const said = evening.map(o => `${(o.task.title || "An event").split("\n")[0].slice(0, 60)} at ${o.time}`).join(", ");
      add(`evening ${evening.map(o => o.time).join(",")}`, notice, `This evening you have ${said}.`, routine.eventWarnSound);
    }
  }
  // The Goal Shepherd's check-in, a meeting putting it off until the meeting is over.
  if (routine.goalCheckOn && isTimeText(routine.goalCheckAt)) {
    let notice = timeMinutes(routine.goalCheckAt);
    for (const m of [...busy].sort((a, b) => a.start - b.start || a.end - b.end)) if (m.start <= notice && notice < m.end) notice = m.end;
    goalCheckins(goals, tasks, key, saved).forEach(({ goal, kind, text }, i) => add(`goal ${goal.id} ${kind}`, notice + GOAL_NUDGE_GAP * i, text, routine.goalCheckSound, false));
  }
  return list.filter(a => routine[shepherdOf(a.id)] !== false && !busy.some(m => a.at >= m.start && a.at < m.end)).sort((a, b) => a.at - b.at);
}

// The goals as their alarms should take them on a day: the hours the Plan page shows for it. That is
// the week's own calendar (goalsFor of weeks-core.js), and where the week was painted over (the
// "actuals" document of actual-core.js) the painted hours, for today and for a later day that was
// painted differently from what the Goals page intends; so that a day's hours moved on the Plan page
// move the alarms. "next" is the next-week document, "today" a "YYYY-MM-DD".
function goalsForAlarms(goals, next, actuals, key, today) {
  const intended = goalsFor(goals, next, key, today);
  const kept = actuals?.[mondayOf(key)];
  if (!kept?.slots || key < today) return intended;
  const day = weekdayOf(key);
  const painted = kept.slots.filter(s => s[1] === day);
  const same = JSON.stringify(painted.map(([id, , start, end]) => [id, start, end]).sort()) ===
    JSON.stringify(intended.filter(g => !g.met && !g.inactive).flatMap(g => g.slots.filter(s => s.day === day).map(s => [g.id, s.start, s.end])).sort());
  if (key > today && same) return intended;
  const ids = new Set(painted.map(s => s[0]));
  return intended.map(g => ({ ...g, slots: ids.has(g.id) ? painted.filter(s => s[0] === g.id).map(([, d, start, end]) => ({ day: d, start, end })) : g.slots.filter(s => s.day !== day) }));
}

// The time a weekday's goals need for travel, as { goal, start, end, label } in
// minutes: to each goal's hours before them, and from them after.
function travelBands(goals, weekday) {
  return goals.filter(g => !g.met && !g.inactive).flatMap(goal => {
    const { before, after } = travelOf(goal);
    const slots = goal.slots.filter(s => s.day === weekday);
    // "Once a day" (the default): travel to the first stretch of the day and from the last.
    const once = goal.travelOnce !== false;
    const first = Math.min(...slots.map(s => s.start)), last = Math.max(...slots.map(s => s.end));
    return slots.flatMap(s => [
      before && (!once || s.start === first) && { goal, start: Math.max(0, s.start - before), end: s.start, label: `Travel to ${goal.name}` },
      after && (!once || s.end === last) && { goal, start: s.end, end: Math.min(1440, s.end + after), label: `Travel from ${goal.name}` },
    ].filter(Boolean));
  });
}

// The stretch of a weekday spent waking and getting ready, { start, end, label }, or null.
function routineBand(saved, weekday, shift) {
  const routine = routineOf(saved);
  if (!routine.enabled) return null;
  const { kind, wake, ready } = stageTimes(withShift(routine, weekday, shift), weekday);
  return ready > wake ? { start: wake, end: Math.min(1440, ready), label: kind === "off" ? "Getting ready (holiday)" : "Getting ready" } : null;
}

// The lines the calendars draw across a weekday: waking and bed time, unless alarms are off.
// For a day on which waking or going to bed was deferred ("shifts" is that day's record), they are
// where the flow now begins, and each deferral is marked at the time it was asked for, with the
// time the alarm was finally heard, when the user was up or going to bed.
function routineLines(saved, weekday, record) {
  if (!routineOf(saved).enabled) return [];
  const shift = shiftOf({ day: record }, "day");
  const routine = withShift(routineOf(saved), weekday, shift), { wake } = profileOn(routine, weekday);
  const lines = [
    { at: timeMinutes(wake), kind: "wake", label: `Wake ${wake}` },
    { at: timeMinutes(routine.bed), kind: "bed", label: `Bed ${routine.bed}` },
  ];
  for (const [kind, said] of [["wake", "waking"], ["sleep", "going to bed"]]) {
    for (const d of record?.[kind]?.deferrals || []) {
      lines.push({ at: timeMinutes(d.at), kind: "deferred", label: `Deferred ${said} ${d.by} min (${d.at})` });
    }
    const heard = record?.[kind]?.heard;
    if (heard) lines.push({ at: timeMinutes(heard), kind: "was-up", label: `${kind === "wake" ? "Up" : "Getting ready for bed"} ${heard}` });
  }
  return lines;
}

if (typeof module !== "undefined") module.exports = { youtubeVideo, goalsForAlarms, DEFER_MINUTES, DEFER_KINDS, shiftOf, withShift, canDefer, laterBy, SOUNDS, DEFAULT_ROUTINE, routineOf, travelBands, routineBand, profileOn, stageTimes, morningState, lockWindow, stageText, spokenTime, timeMinutes, readyMinutes, sleepTimes, sleepMinutes, sleepEighths, hoursText, wakeText, isMeeting, farWarned, travelOf, alarmsFor, routineLines, meetingTimes, withContentTime, isHabitType, targetChoices, takesTarget, goalTarget, goalGap, targetProgress, goalRisk, goalProgress, goalCheckin, goalCheckins, popupSlot };
