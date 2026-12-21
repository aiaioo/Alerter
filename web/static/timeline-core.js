// Events as lists with a timeline. Needs plan-core.js (addDays, kindOf, nextOccurrence). No page access here,
// so test_timeline.js can run it under Node.

// A to-do is an event that is not on the calendar (and not a birthday or festival, which are kept apart).
const isTodo = task => !kindOf(task) && task.repeat === "once" && !task.places.length;
// A collaborative one has other people in it.
const isCollaborative = task => (task.people || []).length > 0;
const isDone = task => task.repeat === "once" && task.done;

// How many days a to-do takes, from the days given or the hours (a day of work being eight hours); 0 if neither is given.
const WORKDAY_HOURS = 8;
const effortDays = task => task.days > 0 ? Math.ceil(task.days) : task.hours > 0 ? Math.ceil(task.hours / WORKDAY_HOURS) : 0;
// The day to start by to finish by the due day: it is the due day itself for a day's work or less.
const startBy = task => task.due ? addDays(task.due, -Math.max(0, effortDays(task) - 1)) : null;

// "3 days" or "2 hours", for what a to-do is said to take; "" if nothing is.
const effortText = task => task.days > 0 ? `${task.days} day${task.days === 1 ? "" : "s"}` : task.hours > 0 ? `${task.hours} hour${task.hours === 1 ? "" : "s"}` : "";

// An event put on the calendar several times takes the total of those times: the minutes of its timed places added up.
// (An event with no timed place keeps the minutes it was given.)
function timeAllocated(task) {
  const timed = task.repeat === "once" ? task.places.filter(p => p.time) : [];
  return timed.length ? timed.reduce((sum, p) => sum + p.length, 0) : null;
}
const withTotal = task => { const total = timeAllocated(task); return total === null || total === task.length ? task : { ...task, length: total }; };
// "1h 30m", "45m".
const minutesText = m => m < 60 ? `${m}m` : `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ""}`;

// On the calendar once, and every place has gone by.
const isPast = (task, today) => !kindOf(task) && task.repeat === "once" && task.places.length > 0 && task.places.every(p => p.date < today);
const lastDay = task => task.places.map(p => p.date).sort().pop() ?? task.due ?? null;

// Where each task goes on a timeline: { key (a day, or null for no day), time, task }. "todos" are placed by the day to
// start by, the most urgent (earliest, so any that are late) first, those with no day last; "pending" by when they next
// come; "past" by when they last were, the latest first.
function timelineOf(tasks, mode, today) {
  const rows = tasks.map((task, i) => {
    if (mode === "todos") return { task, i, key: startBy(task), time: task.dueTime || "" };
    if (mode === "past" || mode === "done") return { task, i, key: lastDay(task), time: "" };
    const at = nextOccurrence(task, today);
    return { task, i, key: at?.date ?? null, time: at?.time || "" };
  });
  const sign = mode === "past" || mode === "done" ? -1 : 1;
  return rows.sort((a, b) => (a.key === null) - (b.key === null) || sign * String(a.key).localeCompare(String(b.key)) || sign * a.time.localeCompare(b.time) || a.i - b.i);
}

// When something on a day is over, as "YYYY-MM-DD HH:MM": an event when it ends, a to-do at its finish-by time, and
// what has no time at the evening's ("evening", in minutes).
const overAt = (day, time, length, evening) => `${day} ${timeOf(Math.min(time ? minutesOf(time) + (length || 0) : evening, 1440))}`;

// What is still undone and was over after "since" and by "now" (both as overAt gives them):
// events by their places, and to-dos by the day they are due. Each is { task, kind: "event" | "todo", place }.
function dueOn(tasks, since, now, evening) {
  const come = at => at > since && at <= now;
  return tasks.flatMap(task => {
    if (kindOf(task) || task.repeat !== "once" || task.done) return [];
    const place = task.places.find(p => come(overAt(p.date, p.time, p.length, evening)));
    if (place) return [{ task, kind: "event", place }];
    return !task.places.length && task.due && come(overAt(task.due, task.dueTime, 0, evening)) ? [{ task, kind: "todo", place: null }] : [];
  });
}

// The task put off to the day after: an event's place moves, a to-do's finish-by day moves.
function deferred(task, entry, day) {
  return entry.kind === "event" ? movePlace(task, entry.place.id, day, entry.place.time) : { ...task, due: day };
}

if (typeof module !== "undefined") module.exports = { isTodo, isCollaborative, isDone, effortDays, effortText, timeAllocated, withTotal, minutesText, startBy, isPast, timelineOf, dueOn, deferred, overAt };
