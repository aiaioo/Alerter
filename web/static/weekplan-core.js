// Planning a week, in the order it has to be done: there must be goals to choose from; priorities are chosen from them;
// the priorities are given time on the calendar; and tasks go into that time. The Plan page shows the first step not yet
// done above the calendar (weekplan.js), and the suggestions put it first (suggestions.js).
// A time-critical goal (at risk, or to finish within CRITICAL_DAYS days or already past that day) that is not among the
// week's priorities is put forward to be made one.
// Needs plan-core.js, weeks-core.js, routine-core.js (goalsForAlarms) and aims-core.js (PRIORITIES).

// The event set aside for planning is marked as this; without one, planning is taken to be on Sunday at 18:00.
const PLAN_KEY = "plan-week", PLAN_DAY = 0, PLAN_TIME = "18:00";

const CRITICAL_DAYS = 7;

// The open goals that are time-critical, those at risk first, then the soonest to finish. "atRisk" is a set of ids.
function criticalGoals(goals, today, atRisk = new Set()) {
  const soon = addDays(today, CRITICAL_DAYS);
  return goals.filter(g => !g.met && (atRisk.has(g.id) || (g.due && g.due <= soon)))
    .sort((a, b) => atRisk.has(b.id) - atRisk.has(a.id) || (a.due || "9").localeCompare(b.due || "9"));
}

// Why a goal is time-critical, in a few words.
function criticalText(goal, today, atRisk = new Set()) {
  if (goal.due && goal.due < today) return "past its end date";
  if (atRisk.has(goal.id)) return "at risk of missing its end date";
  const days = (Date.parse(goal.due) - Date.parse(today)) / 86400000;
  return days === 0 ? "due today" : days === 1 ? "due tomorrow" : `due in ${days} days`;
}

const planSession = tasks => tasks.find(t => t.suggestion === PLAN_KEY && t.places?.length);

// The Monday of the week to be planned: this week's, until planning time at the end of the week (Friday to Sunday), from
// which it is next week's. Planning early in a week is for that week. "minute" is the minutes since midnight.
function planningMonday(tasks, today, minute) {
  const place = planSession(tasks)?.places[0];
  const fromMonday = weekday => (weekday + 6) % 7;
  const day = fromMonday(place ? weekdayOf(place.date) : PLAN_DAY), now = fromMonday(weekdayOf(today));
  const [h, m] = (place?.time || PLAN_TIME).split(":").map(Number);
  return day >= 4 && (now > day || (now === day && minute >= h * 60 + m)) ? nextMondayOf(today) : mondayOf(today);
}

// The first planning day and time from now on: where a new planning event goes.
function firstSession(today, minute) {
  const [h, m] = PLAN_TIME.split(":").map(Number);
  const days = (PLAN_DAY - weekdayOf(today) + 7) % 7;
  return { date: addDays(today, days || (minute < h * 60 + m ? 0 : 7)), time: PLAN_TIME };
}

// { monday, steps: [{ id, name, done }], step, missing } for the week that begins on "monday". "step" is the first not
// done (null once all are), "missing" the goals still without what it asks for, and "short" how many more of them need
// hours: not every priority has to be given time, only PRIORITIES of them (all, where there are fewer goals).
function weekPlan({ goals, next, actuals, chosen, tasks, monday, today, atRisk }) {
  const open = goals.filter(g => !g.met);
  const ids = prioritiesOf(chosen, monday);
  const priorities = ids.map(id => open.find(g => g.id === id)).filter(Boolean);
  const days = Array.from({ length: 7 }, (_, i) => addDays(monday, i)).map(date => {
    const weekday = weekdayOf(date);
    return { weekday, goals: goalsForAlarms(goals, next, actuals, date, today),
      tasks: dayPlan(tasks, date).filter(o => o.time && o.task.suggestion !== PLAN_KEY) };
  });
  const slotsOn = (day, id) => day.goals.find(g => g.id === id)?.slots.filter(s => s.day === day.weekday && s.end > s.start) || [];
  const noHours = priorities.filter(g => !days.some(d => slotsOn(d, g.id).length));
  // A task is a goal's if it is for it, or is on the calendar over its hours.
  const noTask = priorities.filter(g => !noHours.includes(g)).filter(g => !days.some(d => d.tasks.some(o => {
    const [h, m] = o.time.split(":").map(Number), start = h * 60 + m, end = start + (o.length || 60);
    return o.task.goal === g.id || slotsOn(d, g.id).some(s => start < s.end && end > s.start);
  })));
  const need = Math.min(PRIORITIES, Math.max(open.length, 1));
  const enough = priorities.length >= need, short = Math.max(0, need - (priorities.length - noHours.length));
  const steps = [
    { id: "goals", name: "Set goals", done: open.length >= PRIORITIES, missing: [] },
    { id: "priorities", name: "Prioritize", done: enough, missing: [] },
    { id: "hours", name: "Give them time", done: enough && !short, missing: noHours },
    { id: "tasks", name: "Add tasks", done: enough && !short && !noTask.length, missing: noTask },
  ];
  const first = steps.find(s => !s.done);
  const critical = criticalGoals(open, today, atRisk).filter(g => !ids.includes(g.id));
  return { monday, steps, step: first?.id ?? null, missing: first?.missing ?? [], priorities: priorities.length, open: open.length, need, short, critical };
}

// Nudges about habit-forming goals for the week that begins on "monday". "habits" are the open, active ones, and
// "slotsIn(id, week)" the hours one has in a week. One given time in any of the "back" weeks before, and none now (in no
// week of the month so far, if "monthly"), is to be continued: { kind: "repeat", goal, week, slots } with the latest
// week it had some. With no habit-forming goal at all: { kind: "create" }; with none ever given time: { kind: "none" }.
function habitNudges({ habits, monday, back, monthly, slotsIn }) {
  if (!habits.length) return [{ kind: "create" }];
  const weeks = Array.from({ length: back + 1 }, (_, i) => addDays(monday, -7 * i));
  const nudges = habits.flatMap(goal => {
    const period = monthly(goal) ? weeks.filter(w => w.slice(0, 7) === monday.slice(0, 7)) : [monday];
    if (period.some(w => slotsIn(goal.id, w).length)) return [];
    const week = weeks.find(w => !period.includes(w) && slotsIn(goal.id, w).length);
    return week ? [{ kind: "repeat", goal, week, slots: slotsIn(goal.id, week) }] : [];
  });
  if (nudges.length || habits.some(g => weeks.some(w => slotsIn(g.id, w).length))) return nudges;
  return [{ kind: "none", goal: habits[0] }];
}

// What the step asks for, in a line. "when" is "this week" or "next week".
function stepText({ step, missing, priorities, open, need, short }, when) {
  const names = missing.map(g => g.name).join(", ");
  if (step === "goals") return `Add ${PRIORITIES - open} more ${PRIORITIES - open === 1 ? "goal" : "goals"}, so that there are ${PRIORITIES} to prioritize`;
  if (step === "priorities") {
    return priorities ? `Choose ${PRIORITIES - priorities} more priority ${PRIORITIES - priorities === 1 ? "goal" : "goals"} for ${when}`
      : `Choose ${PRIORITIES} priority goals for ${when}`;
  }
  // Why the step is still to do: how many need hours, and how many have them.
  if (step === "hours") {
    const have = need - short;
    return `This step needs ${need} priority ${need === 1 ? "goal" : "goals"} with time on the calendar ${when}, and ${have || "none"} ${have > 1 ? "have" : "has"} it. `
      + `Give time to ${short < missing.length ? `${short} more of: ` : ""}${names}`;
  }
  if (step === "tasks") return `Add a task ${when} for ${names}`;
  return "";
}

if (typeof module !== "undefined") module.exports = { habitNudges, PLAN_KEY, criticalGoals, criticalText, planSession, planningMonday, firstSession, weekPlan, stepText };
