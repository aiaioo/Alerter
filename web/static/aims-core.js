// The Goal Shepherd's aims, and what it suggests today so that they are met (the Shepherds page, aims.js):
//   day       no day of the week ahead is left without time for a goal; an empty day is named without naming
//             a goal, and one later than tomorrow goes below the other suggestions
//   dates     at least DATED_GOALS goals have a day to finish by
//   priority  PRIORITIES of those goals are chosen as each week's priorities, and get time
//   habits    an active habit-forming (repeating) goal, which is one with a target such as three times a week or twice a
//             month, has that on the calendar this week and next
//   late      a goal not completed by its end date is put off, by a week or a month
// The priorities are those chosen on the Plan page (Prioritize goals).
// Needs plan-core.js (addDays, addMonths), weeks-core.js (mondayOf, prioritiesOf) and routine-core.js (goalTarget, targetProgress).
const DATED_GOALS = 6, PRIORITIES = 3, AIM_DAYS = 7;

// The priorities chosen for the week of "today", as the ids of goals still open. "doc" is the "priorities" document.
const prioritiesOn = (goals, doc, today) =>
  prioritiesOf(doc, mondayOf(today)).filter(id => goals.some(g => g.id === id && !g.met)).slice(0, PRIORITIES);

// The end date a week or a month from today.
const dueIn = (today, span) => span === "week" ? addDays(today, 7) : addMonths(today, 1);

// The goal with a new end date. Moving one it already had is kept as a slip, as "Put off" on the goal's page keeps it.
function withDue(goal, due, today) {
  if (!goal.due) return { ...goal, due };
  const slip = { on: today, due, was: goal.due, ...(goal.dueTime ? { dueTime: goal.dueTime, wasTime: goal.dueTime } : {}) };
  return { ...goal, due, slips: [...(goal.slips || []), slip].slice(-50) };
}

// The habit-forming goals short of their targets, as { goal, when, text }. "weeks" is the goals as they stand this week and
// next, each with that week's hours. A day's or a week's target is looked for in each week, this one first; a month's in the
// two weeks together, as its share of a fortnight.
function habitGaps([now, next]) {
  const habits = now.filter(g => !g.met && !g.inactive && goalTarget(g));
  return { total: habits.length, short: habits.flatMap(goal => {
    const later = { ...goal, slots: next.find(g => g.id === goal.id)?.slots || [] };
    const t = goalTarget(goal);
    if (t.per === "month") {
      const slots = [...goal.slots, ...later.slots].filter(s => s.end > s.start);
      const have = t.unit === "times" ? slots.length : slots.reduce((sum, s) => sum + s.end - s.start, 0) / 60;
      const need = t.amount * 2 * 12 / 52;
      return have >= (t.unit === "times" ? Math.ceil(need) : need) ? [] : [{ goal, when: "this week or next", text: targetProgress(goal).text.split(":")[0] }];
    }
    for (const [when, week] of [["this week", goal], ["next week", later]]) {
      const { value, max, text } = targetProgress(week);
      if (value < max) return [{ goal, when, text }];
    }
    return [];
  }) };
}

// { goals, chosen (the "priorities" document), today, timedOn: day -> Set of the ids of goals with hours that day,
//   weeks: [this week's goals, next week's] (as habitGaps takes them) }
// gives { status: { day, dates, priority, habits? }, suggestions: [{ key, aim, title, goalId?, to, later? }] }.
// "title" is what the task is called if it is added to the list; "to" is where it is done ("plan", "goals", "priorities").
function aimsToday({ goals, chosen, today, timedOn, weeks }) {
  const open = goals.filter(g => !g.met);
  const dated = open.filter(g => g.due);
  const ids = prioritiesOn(goals, chosen, today);
  const priorities = ids.map(id => open.find(g => g.id === id));
  const needed = Math.min(PRIORITIES, open.length);
  const suggestions = [];
  const suggest = (aim, key, title, to, goalId) => suggestions.push({ aim, key, title, to, ...(goalId ? { goalId } : {}) });
  const named = day => day === today ? "today" : day === addDays(today, 1) ? "tomorrow"
    : `on ${new Date(`${day}T12:00`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "short" })}`;

  for (const goal of open.filter(g => g.due && g.due < today)) {
    const was = new Date(`${goal.due}T12:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
    suggest("late", `late:${goal.id}:${goal.due}`, `Defer ${goal.name} by a week or a month: it was due on ${was}`, "goals", goal.id);
  }

  const empty = Array.from({ length: AIM_DAYS }, (_, i) => addDays(today, i)).filter(day => !timedOn(day).size);
  if (empty.length && open.length) {
    const day = named(empty[0]).replace(/^on /, "");
    suggest("day", `day:${empty[0]}`, `${day[0].toUpperCase()}${day.slice(1)} has no time for any goal`, "plan");
    // One further off than tomorrow can wait: it goes below the other suggestions.
    if (empty[0] > addDays(today, 1)) suggestions.at(-1).later = true;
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
  // A priority with no time today.
  const timed = timedOn(today);
  for (const goal of priorities.filter(g => !timed.has(g.id))) {
    suggest("priority", `work:${goal.id}:${today}`, `Give time to your priority ${goal.name} today`, "plan", goal.id);
  }
  const habits = weeks ? habitGaps(weeks) : { total: 0, short: [] };
  for (const { goal, when, text } of habits.short) {
    suggest("habits", `habit:${goal.id}:${when}`, `Put ${goal.name} on the calendar ${when}. ${text}`, "plan", goal.id);
  }
  return {
    status: {
      ...(habits.total && { habits: `${habits.total - habits.short.length} of ${habits.total} habit goals have their time on the calendar` }),
      day: empty.length ? `${AIM_DAYS - empty.length} of the next ${AIM_DAYS} days have time for a goal` : `Each of the next ${AIM_DAYS} days has time for a goal`,
      dates: `${Math.min(dated.length, DATED_GOALS)} of ${DATED_GOALS} goals have an end date`,
      priority: `${ids.length} of ${PRIORITIES} priorities chosen for this week`,
    },
    suggestions,
  };
}

if (typeof module !== "undefined") module.exports = { DATED_GOALS, PRIORITIES, prioritiesOn, aimsToday, dueIn, withDue };
