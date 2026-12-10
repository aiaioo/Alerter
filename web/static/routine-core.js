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

const DEFAULT_ROUTINE = {
  // On unless switched off. The working-day morning is the one alerter.py has always
  // run: up at 5:30, then a stage every 15 minutes.
  enabled: true, offDays: [0, 6], lockUntilReady: false,
  off: {
    wake: "07:00", wakeSound: "voice", wakeRepeat: true,
    stages: [
      { name: "Brush your teeth", minutes: 10, sound: "voice", say: "Good morning. Brush your teeth." },
      { name: "Bathe", minutes: 20, sound: "voice", say: "Time to bathe." },
      { name: "Breakfast", minutes: 30, sound: "voice", say: "Time for a relaxed breakfast." },
    ],
  },
  wake: "05:30", wakeRepeat: true, bed: "22:30", wakeSound: "voice", bedSound: "voice", warnSound: "voice", warnMinutes: 10,
  eventWarnSound: "voice", eventWarnMinutes: 10, eventWarnAgain: 5,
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
  stages: [
    { name: "Brush your teeth", minutes: 15, sound: "voice", say: "It's time to go to work. Brush your teeth." },
    { name: "Breakfast", minutes: 15, sound: "voice", say: "Stop brushing your teeth now. Time for breakfast! Put the water on to heat for your bath." },
    { name: "Bathe and shave", minutes: 15, sound: "voice", say: "Finish your breakfast now. The water should be hot by now. Time to bathe and shave." },
    { name: "Dress and pack", minutes: 15, sound: "voice", say: "Time to get dressed and pack your bag for work." },
    { name: "Leave", minutes: 15, sound: "voice", say: "Time to leave the house and go to work!" },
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

// The morning for a weekday (0 is Sunday): its wake time, sound and stages, and
// whether it is a working day or a holiday.
function profileOn(routine, weekday) {
  const off = routine.offDays.includes(weekday);
  const { wake, wakeSound, wakeRepeat, wakeSay, stages } = off ? routine.off : routine;
  return { kind: off ? "off" : "work", wake, wakeSound, wakeRepeat, wakeSay, stages };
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
  if (!routine.enabled || !routine.lockUntilReady) return null;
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

// The stretches of a day, as { start, end } minutes, taken up by meetings.
function meetingTimes(tasks, key) {
  return dayPlan(tasks, key).filter(o => o.time && !o.done && isMeeting(o.task))
    .map(o => ({ start: minutesOf(o.time), end: minutesOf(o.time) + (o.length || 60), title: o.task.title }));
}

// A goal's travel to and from its hours, in minutes.
const travelOf = goal => ({ before: Number(goal.travelBefore) || 0, after: Number(goal.travelAfter) || 0 });

// Every alarm for one day, in order: { id, at (minutes), text, sound }. Alarms
// that fall inside a meeting are left out.
function alarmsFor(key, routine, goals, tasks) {
  if (!routine?.enabled) return [];
  const list = [];
  const add = (id, at, text, sound, repeat, style, extra = {}) => { if (at >= 0 && at < 1440 && sound !== "none") list.push({ id, at, text, sound, repeat: !!repeat, ...(style ? { style } : {}), ...extra }); };
  const day = weekdayOf(key);
  const morning = profileOn(routine, day);
  const wake = timeMinutes(morning.wake);
  add("wake", wake, wakeText(morning.wake, morning.wakeSay), morning.wakeSound, morning.wakeRepeat, "gentle");
  let at = wake;
  morning.stages.forEach((stage, i) => {
    add(`stage${i}`, at, stageText(stage), stage.sound, stage.repeat);
    at += Number(stage.minutes) || 0;
  });
  // The sleep routine: only the first step asks for an answer; the rest are quiet.
  const sleep = sleepTimes(routine);
  sleep.getReady.forEach((stage, i) => add(`sleepBefore${i}`, stage.start, stageText(stage), stage.sound, i === 0 && stage.repeat, undefined, i === 0 ? {
    ...(stage.afterHeard ? { afterHeard: stage.afterHeard } : {}) } : { quiet: true }));
  add("bed", sleep.goToBed.start, routine.bedSay || "Time to get into bed", routine.bedSound, false, undefined, { quiet: true });
  sleep.then.forEach((stage, i) => add(`sleepAfter${i}`, stage.start, stageText(stage), stage.sound, false, undefined, { quiet: true, ...(stage.sound === "lullaby" ? { minutes: Number(stage.minutes) || 0 } : {}) }));
  const warn = Number(routine.warnMinutes) || 0;
  for (const goal of goals.filter(g => !g.met && !g.inactive)) {
    const { before } = travelOf(goal);
    goal.slots.filter(s => s.day === day).forEach((s, i) => {
      const id = `${goal.id} ${i}`;
      if (warn) add(`${id} warn`, s.start - before - warn, `${goal.name} ${before ? "needs you to leave" : "starts"} in ${warn} minutes`, routine.warnSound, routine.warnRepeat);
      if (before) add(`${id} leave`, s.start - before, `Leave now for ${goal.name}. Travel takes ${before} minutes.`, routine.warnSound, routine.warnRepeat);
      add(`${id} start`, s.start, `Time to start ${goal.name}`, routine.warnSound, routine.warnRepeat);
    });
  }
  // A warning before each timed event that is not done, from the calendar.
  // The first, and then a closer one ("eventWarnAgain"), unless it is the same time.
  const eventWarn = Number(routine.eventWarnMinutes) || 0, eventAgain = Number(routine.eventWarnAgain) || 0;
  for (const o of dayPlan(tasks, key)) {
    if (!o.time || o.done) continue;
    const title = (o.task.title || "An event").split("\n")[0].slice(0, 60);
    if (eventWarn) add(`event ${o.task.id} ${o.time}`, minutesOf(o.time) - eventWarn, `${title} starts in ${eventWarn} minutes`, routine.eventWarnSound, routine.eventWarnRepeat);
    if (eventAgain && eventAgain !== eventWarn) add(`event ${o.task.id} ${o.time} again`, minutesOf(o.time) - eventAgain, `${title} starts in ${eventAgain} minutes`, routine.eventWarnSound, routine.eventWarnRepeat);
  }
  const busy = meetingTimes(tasks, key);
  return list.filter(a => !busy.some(m => a.at >= m.start && a.at < m.end)).sort((a, b) => a.at - b.at);
}

// The time a weekday's goals need for travel, as { goal, start, end, label } in
// minutes: to each goal's hours before them, and from them after.
function travelBands(goals, weekday) {
  return goals.filter(g => !g.met && !g.inactive).flatMap(goal => {
    const { before, after } = travelOf(goal);
    return goal.slots.filter(s => s.day === weekday).flatMap(s => [
      before && { goal, start: Math.max(0, s.start - before), end: s.start, label: `Travel to ${goal.name}` },
      after && { goal, start: s.end, end: Math.min(1440, s.end + after), label: `Travel from ${goal.name}` },
    ].filter(Boolean));
  });
}

// The stretch of a weekday spent waking and getting ready, { start, end, label }, or null.
function routineBand(saved, weekday) {
  const routine = routineOf(saved);
  if (!routine.enabled) return null;
  const { kind, wake, ready } = stageTimes(routine, weekday);
  return ready > wake ? { start: wake, end: Math.min(1440, ready), label: kind === "off" ? "Getting ready (holiday)" : "Getting ready" } : null;
}

// The lines the calendars draw across a weekday: waking and bed time, unless alarms are off.
function routineLines(saved, weekday) {
  if (!routineOf(saved).enabled) return [];
  const routine = routineOf(saved), { wake } = profileOn(routine, weekday);
  return [
    { at: timeMinutes(wake), kind: "wake", label: `Wake ${wake}` },
    { at: timeMinutes(routine.bed), kind: "bed", label: `Bed ${routine.bed}` },
  ];
}

if (typeof module !== "undefined") module.exports = { SOUNDS, DEFAULT_ROUTINE, routineOf, travelBands, routineBand, profileOn, stageTimes, morningState, lockWindow, stageText, spokenTime, timeMinutes, readyMinutes, sleepTimes, sleepMinutes, sleepEighths, hoursText, wakeText, isMeeting, travelOf, alarmsFor, routineLines, meetingTimes };
