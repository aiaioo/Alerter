// Dates and repeats for the Plan page. Dates are "YYYY-MM-DD" and times "HH:MM",
// both local. No page access here, so test_plan.js can run it under Node.

const REPEATS = {
  once: "Just once", daily: "Every day", weekly: "Every week", twice: "Twice a week",
  monthly: "Every month", quarterly: "Every 3 months", yearly: "Every year",
};

const pad = n => String(n).padStart(2, "0");
const keyOf = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
// Noon, so that daylight saving changes never shift the day.
const dateOf = key => { const [y, m, d] = key.split("-").map(Number); return new Date(y, m - 1, d, 12); };
const addDays = (key, n) => { const d = dateOf(key); d.setDate(d.getDate() + n); return keyOf(d); };
const weekdayOf = key => dateOf(key).getDay();
const minutesOf = time => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
const timeOf = minutes => `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
const daysInMonth = (y, m) => new Date(y, m + 1, 0).getDate();

// The same day n months on, or the last day of a month too short to have it.
function addMonths(key, n) {
  const from = dateOf(key);
  const to = new Date(from.getFullYear(), from.getMonth() + n, 1, 12);
  to.setDate(Math.min(from.getDate(), daysInMonth(to.getFullYear(), to.getMonth())));
  return keyOf(to);
}

// Whether the task's pattern lands on this day, ignoring moved occurrences.
function fallsOn(task, key) {
  if (!task.date || key < task.date) return false;
  if (task.repeat === "once") return key === task.date;
  if (task.repeat === "daily") return true;
  if (task.repeat === "weekly" || task.repeat === "twice") return task.days.includes(weekdayOf(key));
  const a = dateOf(task.date), b = dateOf(key);
  const months = (b.getFullYear() - a.getFullYear()) * 12 + b.getMonth() - a.getMonth();
  const every = { monthly: 1, quarterly: 3, yearly: 12 }[task.repeat];
  return months % every === 0 && addMonths(task.date, months) === key;
}

// What the task puts on a day. "orig" names the occurrence even after it moves.
function occurrences(task, key) {
  const moved = task.moved || {};
  const found = fallsOn(task, key) && !moved[key] ? [{ orig: key, time: task.time }] : [];
  for (const [orig, to] of Object.entries(moved)) if (to.date === key) found.push({ orig, time: to.time });
  return found.map(o => ({ ...o, task, date: key, done: Boolean((task.done || {})[o.orig]) }));
}

// Timed things in order, after the ones with no time.
const dayPlan = (tasks, key) => tasks.flatMap(t => occurrences(t, key))
  .sort((a, b) => (a.time || "").localeCompare(b.time || ""));

// The weekdays a weekly or twice-weekly task uses when first put on a day.
function defaultDays(repeat, key) {
  const day = weekdayOf(key);
  return repeat === "twice" ? [day, (day + 3) % 7] : [day];
}

// Puts a task (or its whole series) on a day. A time of null means "any time".
// "from" is the occurrence being dragged, so the other weekday of a pair stays.
function schedule(task, key, time, from) {
  const next = { ...task, date: key, time, moved: {} };
  if (task.repeat === "weekly") next.days = [weekdayOf(key)];
  if (task.repeat === "twice") {
    const old = from && task.days.includes(weekdayOf(from)) ? weekdayOf(from) : task.days?.[0];
    const other = (task.days || []).find(d => d !== old);
    next.days = other === undefined || other === weekdayOf(key) ? defaultDays("twice", key) : [weekdayOf(key), other];
  }
  // Moving a series must not make its other weekday skip the days before "key".
  if (task.date && task.date < key && ["daily", "weekly", "twice"].includes(task.repeat)) next.date = task.date;
  return next;
}

const moveOne = (task, orig, date, time) => ({ ...task, moved: { ...task.moved, [orig]: { date, time } } });

// One-time tasks whose day went by without being ticked off.
const isMissed = (task, today) => task.repeat === "once" && Boolean(task.date) && task.date < today &&
  !Object.keys(task.done || {}).length;

// What to look at now: whatever is under way, else the next timed thing today.
function nowAndNext(tasks, today, minutes) {
  const timed = dayPlan(tasks, today).filter(o => o.time && !o.done);
  return {
    now: timed.find(o => minutesOf(o.time) <= minutes && minutes < minutesOf(o.time) + o.task.length),
    next: timed.find(o => minutesOf(o.time) > minutes),
  };
}

if (typeof module !== "undefined") {
  module.exports = { addDays, addMonths, fallsOn, occurrences, dayPlan, schedule, moveOne, isMissed, nowAndNext };
}
