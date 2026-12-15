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

// Whether waking, or going to bed, can be deferred 30 minutes more: not past midnight.
const canDefer = (routine, kind, shift) => kind === "wake" || timeMinutes(shift?.moved?.sleep ?? routine.bed) + (shift?.sleep || 0) + DEFER_MINUTES < 1440;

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
  const eventsToday = todays.length ? { afterHeard: `Today you have ${todays.length === 1 ? "one event" : `${todays.length} events`}: ${todays.join(", ")}.` } : {};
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
  sleep.then.forEach((stage, i) => add(`sleepAfter${i}${bedTag}`, stage.start, stageText(stage), stage.sound, false, undefined, { quiet: true, ...(stage.sound === "lullaby" ? { minutes: Number(stage.minutes) || 0 } : {}) }));
  const warn = Number(routine.warnMinutes) || 0, warnAgain = Number(routine.warnAgain) || 0;
  for (const goal of goals.filter(g => !g.met && !g.inactive)) {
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
      if (before) add(`${id} leave`, s.start - before, `Leave now for ${goal.name}. Travel takes ${before} minutes.`, routine.warnSound, routine.warnRepeat, undefined, DELAYABLE);
      add(`${id} start`, s.start, `Time to start ${goal.name}`, routine.warnSound, routine.warnRepeat, undefined, DELAYABLE);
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
  return list.filter(a => !busy.some(m => a.at >= m.start && a.at < m.end)).sort((a, b) => a.at - b.at);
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

if (typeof module !== "undefined") module.exports = { youtubeVideo, goalsForAlarms, DEFER_MINUTES, DEFER_KINDS, shiftOf, withShift, canDefer, laterBy, SOUNDS, DEFAULT_ROUTINE, routineOf, travelBands, routineBand, profileOn, stageTimes, morningState, lockWindow, stageText, spokenTime, timeMinutes, readyMinutes, sleepTimes, sleepMinutes, sleepEighths, hoursText, wakeText, isMeeting, farWarned, travelOf, alarmsFor, routineLines, meetingTimes };
