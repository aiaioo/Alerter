// Allocating time to goals on the Plan page: this week and next week of the goals calendar, painted three hours at a time as on
// the Goals page. The hours of this week are the goals' own "slots"; next week's are in the "nextweek" document (weeks-core.js),
// empty until painted or carried over from this week. No page access, so test_allocate.js can run it
// under Node; it needs the globals of plan-core.js, goals-core.js and weeks-core.js, which the page loads first.

// Next week's own calendar, if there is one for the week after today's.
const roughNextDoc = (next, today) => hasNextWeek(next) && next.week === nextMondayOf(today) ? next : null;

// Whether next week has any hours of its own yet.
const nextPlanned = (next, today) => Object.values(roughNextDoc(next, today)?.slots || {}).some(slots => slots.length);

// Whether carrying this week's hours over is offered: from Saturday on, while next week has not been planned.
const carryDue = (next, today) => [6, 0].includes(weekdayOf(today)) && !nextPlanned(next, today);

// A cell painted with a goal (its id), or erased (id null), on this week (week 0) or next week (week 1), as { goals, next }:
// the goals to save, whose own hours are this week's, and the next-week document. Painting a goal that is not active puts it to
// use, so it becomes active, and gets back only those of its hours that nobody else has taken. A goal that is met takes no paint.
function paintRough(goals, next, today, week, id, day, cell) {
  const goal = id && goals.find(g => g.id === id);
  if (id && (!goal || goal.met)) return { goals, next };
  const viewed = goalsFor(goals, next, week ? nextMondayOf(today) : today, today);
  const painted = id ? paint(viewed, id, day, cell) : erase(viewed, day, cell);
  if (!week) return { goals: painted, next };
  // Next week's hours are kept apart; this week's goals keep this week's hours.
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

// This week's hours of the active goals added to next week's, as { goals, next }; what is already planned there stays, and
// takes precedence. The same goals and next are returned if there is nothing to add.
function carryOver(goals, next, today) {
  const planned = goalsFor(goals, next, nextMondayOf(today), today);
  let list = planned;
  for (const goal of goalsFor(goals, next, today, today).filter(g => !g.met && !g.inactive)) {
    const used = blocking(list, goal.id).filter(other => other.goal.id !== goal.id);
    const free = goal.slots.flatMap(slot => without(slot, used));
    list = list.map(g => g.id === goal.id ? { ...g, slots: free.reduce(join, g.slots) } : g);
  }
  const same = JSON.stringify(roughSlots(list)) === JSON.stringify(roughSlots(planned));
  return same ? { goals, next } : { goals, next: nextWeekOf(list, today) };
}

// A week that has been adjusted is shown from its own copy (the "actuals" document, actual-core.js), so hours allocated or
// taken away afterwards are made in the copy too. "before" and "after" are the week's goals around the change. The same
// record is returned if there is no difference to it.
function followPlan(record, before, after) {
  let slots = record.slots;
  const names = { ...record.goals };
  const added = [];
  for (const goal of after) {
    const was = before.find(g => g.id === goal.id)?.slots || [], now = goal.slots || [];
    // What the goal no longer has is cut from its own painted hours only.
    for (const gone of was.flatMap(slot => without(slot, now))) {
      slots = slots.flatMap(s => s[0] !== goal.id || s[1] !== gone.day ? [s]
        : without({ day: gone.day, start: s[2], end: s[3] }, [gone]).map(left => [goal.id, left.day, left.start, left.end]));
    }
    for (const gained of now.flatMap(slot => without(slot, was))) added.push([goal, gained]);
  }
  for (const [goal, { day, start, end }] of added) {
    slots = paintSlots(slots, goal.id, day, start, end);
    names[goal.id] = { name: goal.name, colour: goal.colour };
  }
  return JSON.stringify(slots) === JSON.stringify(record.slots) ? record : { ...record, slots, goals: names };
}

// The hours of every goal in the week, as { goalId: [{ day, start, end }] }.
const roughSlots = goals => Object.fromEntries(goals.map(g => [g.id, g.slots || []]));

// The minutes of hours a goal has in a week, as the Goals page counts them.
const roughMinutes = goal => (goal.slots || []).reduce((sum, s) => sum + s.end - s.start, 0);

if (typeof module !== "undefined") module.exports = { roughNextDoc, nextPlanned, carryDue, followPlan, paintRough, carryOver, roughSlots, roughMinutes };
