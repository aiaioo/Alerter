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

const GOAL_TYPES = ["Work", "Health", "Study", "Research", "Personal", "Build", "Help", "Relax"];
const typeOf = goal => GOAL_TYPES.includes(goal.type) ? goal.type : "Work";

// How an alarm can sound: spoken, or a tone pattern (played by alarms.js).
const SOUNDS = [["voice", "Spoken voice"], ["chime", "Chime"], ["bell", "Bell"], ["alarm", "Alarm clock"], ["none", "Silent"]];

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
  wake: "05:30", wakeRepeat: true, bed: "22:30", wakeSound: "voice", bedSound: "chime", warnSound: "voice", warnMinutes: 10,
  eventWarnSound: "voice", eventWarnMinutes: 10, eventWarnAgain: 5,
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

// A repeating alarm sounds again this often, for this long at most (seconds).
const REPEAT = { every: 30, cap: 600 };

// A time as it is spoken: "5:30".
const spokenTime = time => `${Number(time.slice(0, 2)) % 12 || 12}:${time.slice(3, 5)}`;
const stageText = stage => stage.say || `${stage.name}. ${stage.minutes} minutes.`;

// Which voice speaks. Voices are { name, lang ("en-US"), local }, whatever the browser's
// speech or the extension's tts gives. The one named is used if there is one. Otherwise
// the best in the user's language: Premium, Enhanced, Natural or Neural ones first, then
// Google's, then ones on this computer, and never the old novelty and robot voices. Gives
// null when none suits, and the browser's own default is used then.
// How an alarm is delivered, apart from its words: "gentle" is slower and softer, for
// waking up. Rate and pitch are as the browser's speech and chrome.tts take them.
const SPEECH_STYLES = { gentle: { rate: 0.85, pitch: 1.1 } };

// What wakes the user: their own words (wakeSay), or a kind, unhurried default.
const wakeText = (time, say) => say || `Good morning. It's ${spokenTime(time)}. Time to wake up, gently. There's no rush, but the day is waiting for you.`;

// Voices that sound soft and warm, preferred (a little) for a gentle alarm.
const SOFT_VOICES = /^(allison|ava|fiona|joana|karen|kate|moira|nicky|samantha|serena|siri|susan|tessa|victoria|zoe)\b/i;

const ROBOT_VOICES = /^(agnes|albert|bad news|bahh|bells|boing|bubbles|cellos|deranged|fred|good news|hysterical|jester|junior|kathy|organ|princess|ralph|superstar|trinoids|whisper|wobble|zarvox)\b/i;
function voiceScore(voice, lang, soft) {
  const want = String(lang || "en").toLowerCase().replace("_", "-"), have = String(voice.lang || "").toLowerCase().replace("_", "-");
  if (have.slice(0, 2) !== want.slice(0, 2)) return -Infinity;
  let score = have === want ? 5 : 0;
  if (/premium|enhanced|natural|neural|siri/i.test(voice.name)) score += 20;
  else if (/^google/i.test(voice.name)) score += 10;
  if (voice.local) score += 2;
  if (soft && SOFT_VOICES.test(voice.name)) score += 8;
  if (ROBOT_VOICES.test(voice.name)) score -= 50;
  return score;
}
function pickVoice(voices, wanted, lang, soft = false) {
  const named = wanted && voices.find(v => v.name === wanted);
  if (named) return named;
  let best = null, top = -Infinity;
  for (const voice of voices) {
    const score = voiceScore(voice, lang, soft);
    if (score > top) { best = voice; top = score; }
  }
  return top > -40 ? best : null;
}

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
  const add = (id, at, text, sound, repeat, style) => { if (at >= 0 && at < 1440 && sound !== "none") list.push({ id, at, text, sound, repeat: !!repeat, ...(style ? { style } : {}) }); };
  const day = weekdayOf(key);
  const morning = profileOn(routine, day);
  const wake = timeMinutes(morning.wake);
  add("wake", wake, wakeText(morning.wake, morning.wakeSay), morning.wakeSound, morning.wakeRepeat, "gentle");
  let at = wake;
  morning.stages.forEach((stage, i) => {
    add(`stage${i}`, at, stageText(stage), stage.sound, stage.repeat);
    at += Number(stage.minutes) || 0;
  });
  add("bed", timeMinutes(routine.bed), "Time to go to bed", routine.bedSound, routine.bedRepeat);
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

if (typeof module !== "undefined") module.exports = { GOAL_TYPES, typeOf, SOUNDS, DEFAULT_ROUTINE, routineOf, travelBands, routineBand, profileOn, stageTimes, morningState, lockWindow, stageText, spokenTime, REPEAT, timeMinutes, readyMinutes, pickVoice, wakeText, SPEECH_STYLES, isMeeting, travelOf, alarmsFor, routineLines, meetingTimes };
