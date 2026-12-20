// The Goal Shepherd's aims, and what it suggests today so that they are met (the Shepherds page, aims.js):
//   day       no day of the week ahead is left without time for a goal
//   dates     at least DATED_GOALS goals have a day to finish by
//   priority  PRIORITIES of those goals are chosen as each week's priorities, and get time
// Needs plan-core.js (addDays) and weeks-core.js (mondayOf).
const DATED_GOALS = 6, PRIORITIES = 3, AIM_DAYS = 7;

// The priorities chosen for the week of "today", as the ids of goals still open. Last week's lapse.
function prioritiesOn(goals, chosen, today) {
  if (chosen?.week !== mondayOf(today)) return [];
  return chosen.ids.filter(id => goals.some(g => g.id === id && !g.met)).slice(0, PRIORITIES);
}

// { goals, chosen (prefs.priorities), today, timedOn: day -> Set of the ids of goals with hours that day }
// gives { status: { day, dates, priority }, suggestions: [{ key, aim, title, goalId?, to }] }.
// "title" is what the task is called if it is added to the list; "to" is where it is done ("plan", "goals", "priorities").
function aimsToday({ goals, chosen, today, timedOn }) {
  const open = goals.filter(g => !g.met);
  const dated = open.filter(g => g.due);
  const ids = prioritiesOn(goals, chosen, today);
  const priorities = ids.map(id => open.find(g => g.id === id));
  const needed = Math.min(PRIORITIES, open.length);
  const suggestions = [];
  const suggest = (aim, key, title, to, goalId) => suggestions.push({ aim, key, title, to, ...(goalId ? { goalId } : {}) });
  const named = day => day === today ? "today" : day === addDays(today, 1) ? "tomorrow"
    : `on ${new Date(`${day}T12:00`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "short" })}`;

  const empty = Array.from({ length: AIM_DAYS }, (_, i) => addDays(today, i)).filter(day => !timedOn(day).size);
  if (empty.length && open.length) {
    const goal = priorities[0] || dated[0] || open[0];
    suggest("day", `day:${empty[0]}`, `Set aside time for ${goal.name} ${named(empty[0])}`, "plan", goal.id);
  }
  if (open.length < DATED_GOALS) {
    const more = DATED_GOALS - open.length;
    suggest("dates", "new", `Add ${more} more ${more === 1 ? "goal" : "goals"}, to have ${DATED_GOALS} to work on`, "goals");
  }
  if (dated.length < DATED_GOALS) {
    for (const goal of open.filter(g => !g.due).slice(0, Math.min(PRIORITIES, DATED_GOALS - dated.length))) {
      suggest("dates", `due:${goal.id}`, `Set an end date for ${goal.name}`, "goals", goal.id);
    }
  }
  if (ids.length < needed) {
    suggest("priority", `priority:${mondayOf(today)}`, `Choose ${needed} priority ${needed === 1 ? "goal" : "goals"} for this week`, "priorities");
  }
  // A priority with no time today, unless the day is empty and already asks for it.
  const timed = timedOn(today);
  for (const goal of priorities.filter(g => !timed.has(g.id))) {
    if (suggestions.some(s => s.key === `day:${today}` && s.goalId === goal.id)) continue;
    suggest("priority", `work:${goal.id}:${today}`, `Give time to your priority ${goal.name} today`, "plan", goal.id);
  }
  return {
    status: {
      day: empty.length ? `${AIM_DAYS - empty.length} of the next ${AIM_DAYS} days have time for a goal` : `Each of the next ${AIM_DAYS} days has time for a goal`,
      dates: `${Math.min(dated.length, DATED_GOALS)} of ${DATED_GOALS} goals have an end date`,
      priority: `${ids.length} of ${PRIORITIES} priorities chosen for this week`,
    },
    suggestions,
  };
}

if (typeof module !== "undefined") module.exports = { DATED_GOALS, PRIORITIES, prioritiesOn, aimsToday };
