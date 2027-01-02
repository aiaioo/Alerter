// The Goal Shepherd's aims, and what it suggests today so that they are met (the Shepherds page, aims.js):
//   goals     at least ACTIVE_GOALS goals are active (neither inactive nor completed)
//   priority  PRIORITIES of those goals are chosen as each week's priorities, and get time
//   day       goals fill at least FILLED_SHARE of the waking hours of at least FILLED_DAYS days of the week ahead; a
//             day short of that is named without naming a goal, and one later than tomorrow goes below the other
//             suggestions
//   dates     at least DATED_GOALS goals have a day to finish by
//   habits    at least HABIT_GOALS goals are active habit-forming (recurring) ones, which have a target such as three
//             times a week or twice a month; HABIT_GOALS of them are among each week's priorities; and at least one of
//             them is on the calendar this week and next
//   late      a goal not completed by its end date is put off, by a week or a month
// The priorities are those chosen on the Plan page (Prioritize goals).
// Needs plan-core.js (addDays, addMonths), weeks-core.js (mondayOf, prioritiesOf) and routine-core.js (isHabitType, goalTarget, hoursText).
const ACTIVE_GOALS = 7, DATED_GOALS = 6, PRIORITIES = 3, AIM_DAYS = 7;
const FILLED_SHARE = 0.5, FILLED_DAYS = 5, HABIT_GOALS = 2;

// The priorities chosen for the week of "today", as the ids of goals still open. "doc" is the "priorities" document.
const prioritiesOn = (goals, doc, today) =>
  prioritiesOf(doc, mondayOf(today)).filter(id => goals.some(g => g.id === id && !g.met)).slice(0, PRIORITIES);

// One day's slots joined where they overlap, so that an hour given to two goals counts once; as wakingCover takes them.
function joinedSlots(slots) {
  const joined = [];
  for (const { day, start, end } of [...slots].sort((a, b) => a.start - b.start)) {
    const last = joined.at(-1);
    if (last && start <= last[3]) last[3] = Math.max(last[3], end);
    else joined.push(["", day, start, end]);
  }
  return joined;
}

// The Task Shepherd's aims: tasks on the calendar cover at least TASK_SHARE of the goals' time today, and of the priority
// goals' time the next day. Time given to two goals, or taken by two tasks, counts once.
const TASK_SHARE = 0.5;

// { of, covered }: the minutes of a day's goal slots, and how many of them its tasks' { start, end } overlap.
function taskCover(slots, tasks) {
  const busy = joinedSlots(tasks.map(t => ({ ...t, day: 0 })));
  let of = 0, covered = 0;
  for (const [, , start, end] of joinedSlots(slots)) {
    of += end - start;
    for (const [, , from, to] of busy) covered += Math.max(0, Math.min(end, to) - Math.max(start, from));
  }
  return { of, covered };
}

// today and next are each { slots, tasks } as taskCover takes them: all the goals' slots today, and the priority goals'
// the next day. Gives { status, suggestions } as aimsToday does. A day with no such goal time has nothing to cover.
function taskAims(day, { today, next }) {
  const parts = [], suggestions = [];
  for (const [name, date, { slots, tasks }, whose] of [["today", day, today, "goal"], ["tomorrow", addDays(day, 1), next, "priority goal"]]) {
    const { of, covered } = taskCover(slots, tasks);
    if (!of) continue;
    // Rounded down, so that just short of the aim does not read as met.
    parts.push(`${Math.floor(covered / of * 100)}% of ${name}'s ${whose} time`);
    if (covered >= of * TASK_SHARE) continue;
    suggestions.push({ aim: "tasks", key: `tasks:${name}:${date}`, to: "plan",
      title: `Put tasks on the calendar ${name}: they cover ${hoursText(covered)} of ${hoursText(of)} of ${whose} time, and the aim is at least ${TASK_SHARE * 100}%` });
  }
  return { status: parts.length ? `Tasks cover ${parts.join(" and ")}` : "", suggestions };
}

// The Task Shepherd's third aim: each week WAITING of the to-dos that have no time on the calendar are put to the user, to
// give a time if they wish. Which ones is settled by the week and each to-do's id, so that they stay the same through the
// week (one that gets a time makes room for another), and others have their turn in other weeks. todos are { id, title }.
const WAITING = 3; // A to-do's goalId, if it has one, goes with it.
function todoAims(day, todos) {
  const week = mondayOf(day);
  const rank = text => [...text].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0, 2166136261);
  const picked = todos.map(t => ({ ...t, at: rank(`${week} ${t.id}`) })).sort((a, b) => a.at - b.at).slice(0, WAITING);
  return picked.map(({ id, title, goalId }) => ({ ...(goalId ? { goalId } : {}), aim: "tasks", key: `todo:${id}:${week}`, to: "todo", todo: id, title: `Do you want to put “${title}” on the calendar?` }));
}

// The end date a week or a month from today.
const dueIn = (today, span) => span === "week" ? addDays(today, 7) : addMonths(today, 1);

// The goal with a new end date. Moving one it already had is kept as a slip, as "Put off" on the goal's page keeps it.
function withDue(goal, due, today) {
  if (!goal.due) return { ...goal, due };
  const slip = { on: today, due, was: goal.due, ...(goal.dueTime ? { dueTime: goal.dueTime, wasTime: goal.dueTime } : {}) };
  return { ...goal, due, slips: [...(goal.slips || []), slip].slice(-50) };
}

const isHabit = goal => !goal.met && !goal.inactive && isHabitType(goal) && !!goalTarget(goal);

// { goals, chosen (the "priorities" document), today, timedOn: day -> Set of the ids of goals with hours that day,
//   filledOn: day -> the share (0 to 1) of that day's waking hours that goals fill, weeks: [this week's goals, next
//   week's], each goal with that week's hours }
// gives { status: { goals, day, dates, priority, habits }, suggestions: [{ key, aim, title, goalId?, to, later? }] }.
// "title" is what the task is called if it is added to the list; "to" is where it is done ("plan", "goals", "priorities").
// The order suggestions are listed in: what is unfinished, then the aims in the order they have to be met, as each needs
// the one before (goals, then priorities, then time for them, then tasks in that time), then what only improves on a plan,
// and what can wait (later) last. Within a rank the order given is kept.
const AIM_ORDER = ["goals", "priority", "day", "tasks", "late", "dates", "habits"];
function inDependencyOrder(suggestions) {
  const rank = s => s.later ? AIM_ORDER.length + 1 : s.entry ? -1 : s.aim ? AIM_ORDER.indexOf(s.aim) : AIM_ORDER.length;
  return [...suggestions].sort((a, b) => rank(a) - rank(b));
}

function aimsToday({ goals, chosen, today, timedOn, filledOn, weeks }) {
  const open = goals.filter(g => !g.met);
  const dated = open.filter(g => g.due);
  const ids = prioritiesOn(goals, chosen, today);
  const priorities = open.filter(g => ids.includes(g.id));
  const needed = Math.min(PRIORITIES, open.length);
  const suggestions = [];
  const suggest = (aim, key, title, to, goalId) => suggestions.push({ aim, key, title, to, ...(goalId ? { goalId } : {}) });
  const named = day => day === today ? "today" : day === addDays(today, 1) ? "tomorrow"
    : `on ${new Date(`${day}T12:00`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "short" })}`;

  for (const goal of open.filter(g => g.due && g.due < today)) {
    const was = new Date(`${goal.due}T12:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
    suggest("late", `late:${goal.id}:${goal.due}`, `Defer ${goal.name} by a week or a month: it was due on ${was}`, "goals", goal.id);
  }

  const week = Array.from({ length: AIM_DAYS }, (_, i) => addDays(today, i));
  const short = week.filter(day => filledOn(day) < FILLED_SHARE);
  const filled = AIM_DAYS - short.length;
  if (filled < FILLED_DAYS && open.length) {
    const day = named(short[0]).replace(/^on /, "");
    suggest("day", `day:${short[0]}`, `${day[0].toUpperCase()}${day.slice(1)} has goals in less than ${FILLED_SHARE * 100}% of its waking hours`, "plan");
    // One further off than tomorrow can wait: it goes below the other suggestions.
    if (short[0] > addDays(today, 1)) suggestions.at(-1).later = true;
  }
  const active = open.filter(g => !g.inactive);
  if (active.length < ACTIVE_GOALS) {
    const more = ACTIVE_GOALS - active.length;
    suggest("goals", "new", `Add ${more} more ${more === 1 ? "goal" : "goals"}, to have ${ACTIVE_GOALS} active`, "goals");
  }
  if (dated.length < DATED_GOALS) {
    for (const goal of open.filter(g => !g.due).slice(0, Math.min(PRIORITIES, DATED_GOALS - dated.length))) {
      suggest("dates", `due:${goal.id}`, `Set an end date for the goal ${goal.name}`, "goals", goal.id);
    }
  }
  if (ids.length < needed) {
    suggest("priority", `priority:${mondayOf(today)}`, `Choose ${needed} priority ${needed === 1 ? "goal" : "goals"} for this week`, "priorities");
  }
  // A priority with no time today.
  const timed = timedOn(today);
  for (const goal of priorities.filter(g => !timed.has(g.id))) {
    suggest("priority", `work:${goal.id}:${today}`, `Give time to your priority ${goal.name} today`, "plan", goal.id);
  }
  // Habit-forming goals: enough of them, enough among this week's priorities, and one on the calendar each week.
  const habits = goals.filter(isHabit);
  if (habits.length < HABIT_GOALS) {
    const more = HABIT_GOALS - habits.length;
    suggest("habits", "habits:new", `Create ${more} more habit-forming ${more === 1 ? "goal" : "goals"}, with a target such as 3 times a week`, "goals");
  }
  const picked = prioritiesOf(chosen, mondayOf(today));
  const prioritized = habits.filter(g => picked.includes(g.id));
  const unpicked = Math.min(HABIT_GOALS, habits.length) - prioritized.length;
  if (unpicked > 0) {
    suggest("habits", `habits:priority:${mondayOf(today)}`, `Make ${unpicked} ${prioritized.length ? "more " : ""}habit-forming ${unpicked === 1 ? "goal a priority" : "goals priorities"} this week`, "priorities");
  }
  // A priority is the one asked for, if there is one.
  const first = prioritized[0] || habits[0];
  const onCalendar = (week, id) => week.some(g => g.id === id && g.slots.some(s => s.end > s.start));
  const bare = first && weeks ? ["this week", "next week"].filter((_, i) => !habits.some(g => onCalendar(weeks[i], g.id))) : [];
  for (const when of bare) {
    suggest("habits", `habit:${when}`, `Put a habit-forming goal, such as ${first.name}, on the calendar ${when}`, "plan", first.id);
  }
  return {
    status: {
      goals: `${Math.min(active.length, ACTIVE_GOALS)} of ${ACTIVE_GOALS} active goals`,
      habits: `${Math.min(habits.length, HABIT_GOALS)} of ${HABIT_GOALS} habit-forming goals created, ${Math.min(prioritized.length, HABIT_GOALS)} of ${HABIT_GOALS} prioritized`,
      day: `${filled} of the next ${AIM_DAYS} days have goals in at least ${FILLED_SHARE * 100}% of their waking hours (the aim is ${FILLED_DAYS})`,
      dates: `${Math.min(dated.length, DATED_GOALS)} of ${DATED_GOALS} goals have an end date`,
      priority: `${ids.length} of ${PRIORITIES} priorities chosen for this week`,
    },
    suggestions: inDependencyOrder(suggestions),
  };
}

if (typeof module !== "undefined") module.exports = { ACTIVE_GOALS, DATED_GOALS, PRIORITIES, FILLED_DAYS, prioritiesOn, joinedSlots, taskCover, taskAims, todoAims, inDependencyOrder, aimsToday, dueIn, withDue };
