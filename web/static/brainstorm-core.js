// Brainstorming rough goals on the Plan page: this week and next week of the goals calendar, painted three hours at a time as on
// the Goals page. The hours of this week are the goals' own "slots"; next week is a copy of them until it is first painted over,
// and then a calendar of its own in the "nextweek" document (weeks-core.js). No page access, so test_brainstorm.js can run it
// under Node; it needs the globals of plan-core.js, goals-core.js and weeks-core.js, which the page loads first.

// Next week's own calendar, if there is one for the week after today's.
const roughNextDoc = (next, today) => hasNextWeek(next) && next.week === nextMondayOf(today) ? next : null;

// A cell painted with a goal (its id), or erased (id null), on this week (week 0) or next week (week 1), as { goals, next }:
// the goals to save, whose own hours are this week's, and the next-week document. Painting a goal that is not active puts it to
// use, so it becomes active, and gets back only those of its hours that nobody else has taken. A goal that is met takes no paint.
function paintRough(goals, next, today, week, id, day, cell) {
  const goal = id && goals.find(g => g.id === id);
  if (id && (!goal || goal.met)) return { goals, next };
  const viewed = goalsFor(goals, next, week ? nextMondayOf(today) : today, today);
  const painted = id ? paint(viewed, id, day, cell) : erase(viewed, day, cell);
  if (!week) return { goals: painted, next };
  // Next week keeps its own hours from the first change on; this week's goals keep this week's hours.
  const changed = roughNextDoc(next, today) || painted.some((g, i) => JSON.stringify(g.slots) !== JSON.stringify(viewed[i].slots));
  if (!changed) return { goals, next };
  let mine = goals;
  for (const g of painted) {
    const was = goals.find(o => o.id === g.id);
    // A goal that painting made active is active this week too, with only the hours of this week that are free.
    if (was && (was.met || was.inactive) && !g.met && !g.inactive) mine = mine.map(o => o.id === g.id ? reopened(mine, o) : o);
  }
  return { goals: mine, next: nextWeekOf(painted, today) };
}

// The hours of every goal in the week, as { goalId: [{ day, start, end }] }.
const roughSlots = goals => Object.fromEntries(goals.map(g => [g.id, g.slots || []]));

// The minutes of hours a goal has in a week, as the Goals page counts them.
const roughMinutes = goal => (goal.slots || []).reduce((sum, s) => sum + s.end - s.start, 0);

if (typeof module !== "undefined") module.exports = { roughNextDoc, paintRough, roughSlots, roughMinutes };
