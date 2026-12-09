// The daily routine behind the alarms: waking, getting ready, bed, and warnings
// before a goal's hours. A routine is { enabled, wake, bed, wakeSound, bedSound,
// warnSound, warnMinutes, stages: [{ name, minutes, sound }] }, times "HH:MM".
// No page access, so test_routine.js can run it under Node. It uses the
// date helpers and dayPlan of plan-core.js, which the page loads first.

const GOAL_TYPES = ["Work", "Health", "Study", "Research", "Personal"];
const typeOf = goal => GOAL_TYPES.includes(goal.type) ? goal.type : "Work";

// How an alarm can sound: spoken, or a tone pattern (played by alarms.js).
const SOUNDS = [["voice", "Spoken voice"], ["chime", "Chime"], ["bell", "Bell"], ["alarm", "Alarm clock"], ["none", "Silent"]];

const DEFAULT_ROUTINE = {
  enabled: false, wake: "06:30", bed: "22:30", wakeSound: "alarm", bedSound: "chime", warnSound: "voice", warnMinutes: 10,
  stages: [
    { name: "Brush your teeth", minutes: 5, sound: "voice" },
    { name: "Bathe", minutes: 20, sound: "voice" },
    { name: "Get dressed", minutes: 10, sound: "voice" },
    { name: "Have breakfast", minutes: 20, sound: "voice" },
  ],
};

// The saved routine with anything missing filled in.
const routineOf = saved => ({ ...DEFAULT_ROUTINE, ...(saved || {}), stages: (saved?.stages || DEFAULT_ROUTINE.stages).map(s => ({ ...s })) });

const clockMinutes = time => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));

// The minutes spent getting ready, from waking.
const readyMinutes = routine => routine.stages.reduce((sum, s) => sum + (Number(s.minutes) || 0), 0);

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
  const add = (id, at, text, sound) => { if (at >= 0 && at < 1440 && sound !== "none") list.push({ id, at, text, sound }); };
  const wake = clockMinutes(routine.wake);
  add("wake", wake, "Time to wake up", routine.wakeSound);
  let at = wake;
  routine.stages.forEach((stage, i) => {
    add(`stage${i}`, at, `${stage.name}. ${stage.minutes} minutes.`, stage.sound);
    at += Number(stage.minutes) || 0;
  });
  add("bed", clockMinutes(routine.bed), "Time to go to bed", routine.bedSound);
  const day = weekdayOf(key);
  const warn = Number(routine.warnMinutes) || 0;
  for (const goal of goals.filter(g => !g.met && !g.inactive)) {
    const { before } = travelOf(goal);
    goal.slots.filter(s => s.day === day).forEach((s, i) => {
      const id = `${goal.id} ${i}`;
      if (warn) add(`${id} warn`, s.start - before - warn, `${goal.name} ${before ? "needs you to leave" : "starts"} in ${warn} minutes`, routine.warnSound);
      if (before) add(`${id} leave`, s.start - before, `Leave now for ${goal.name}. Travel takes ${before} minutes.`, routine.warnSound);
      add(`${id} start`, s.start, `Time to start ${goal.name}`, routine.warnSound);
    });
  }
  const busy = meetingTimes(tasks, key);
  return list.filter(a => !busy.some(m => a.at >= m.start && a.at < m.end)).sort((a, b) => a.at - b.at);
}

// The lines the calendars draw across each day, or none until a routine is saved.
const routineLines = saved => saved ? [
  { at: clockMinutes(routineOf(saved).wake), kind: "wake", label: `Wake ${routineOf(saved).wake}` },
  { at: clockMinutes(routineOf(saved).bed), kind: "bed", label: `Bed ${routineOf(saved).bed}` },
] : [];

if (typeof module !== "undefined") module.exports = { GOAL_TYPES, typeOf, SOUNDS, DEFAULT_ROUTINE, routineOf, clockMinutes, readyMinutes, isMeeting, travelOf, alarmsFor, routineLines, meetingTimes };
