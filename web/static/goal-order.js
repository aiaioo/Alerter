// The standard order of goals, wherever they are listed (see GOAL_ORDER.md): those at risk, the week's
// priorities, those to finish within a week, within two weeks, within a month, repeating ones, then the
// rest; completed goals last. Needs plan-core.js, weeks-core.js and routine-core.js, which the page loads
// first. goalsInOrder has no page access, so test_order.js can run it under Node.

// The goals in the standard order, as a new list. "at" is { today, atRisk: Set of ids, priorities: the ids
// of this week's priorities, in the order chosen }. Goals to finish by a day go soonest first, and
// otherwise goals keep the order they are in.
function goalsInOrder(goals, { today, atRisk, priorities }) {
  const week = addDays(today, 7), fortnight = addDays(today, 14), month = addMonths(today, 1);
  const tier = goal => {
    if (goal.met) return 7;
    if (atRisk.has(goal.id)) return 0;
    if (priorities.includes(goal.id)) return 1;
    // A day that has passed counts as within the week.
    if (goal.due && goal.due <= week) return 2;
    if (goal.due && goal.due <= fortnight) return 3;
    if (goal.due && goal.due <= month) return 4;
    return goalTarget(goal) ? 5 : 6;
  };
  const within = (goal, rank) => rank === 1 ? priorities.indexOf(goal.id) : 0;
  const day = (goal, rank) => [0, 2, 3, 4].includes(rank) ? goal.due || "" : "";
  return goals.map(goal => ({ goal, rank: tier(goal) }))
    .sort((a, b) => a.rank - b.rank || within(a.goal, a.rank) - within(b.goal, b.rank) || day(a.goal, a.rank).localeCompare(day(b.goal, b.rank)))
    .map(entry => entry.goal);
}

// For the pages: the goals given, in the standard order as things stand in the account. It is only for
// showing them; the order they are saved in is not changed.
// The ids of the goals at risk of missing their end date, as things stand in the account.
function atRiskIds(today = keyOf(new Date())) {
  const open = withContentTime((store.get("goals") || []).filter(g => !g.met), store.get("content-days"));
  const tasks = (store.get("tasks") || []).map(t => upgrade(t, () => crypto.randomUUID()));
  const routine = routineOf(store.get("routine")), cache = {};
  return new Set(open.filter(g => goalRisk(g, open, tasks, today, routine, undefined, cache)?.status === "risk").map(g => g.id));
}

function inGoalOrder(goals) {
  const today = keyOf(new Date());
  return goalsInOrder(goals || [], { today, atRisk: atRiskIds(today), priorities: prioritiesOf(store.get(PRIORITY_KEY), mondayOf(today)) });
}

if (typeof module !== "undefined") module.exports = { goalsInOrder };
