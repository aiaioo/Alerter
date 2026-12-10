// The goals calendar for this week and for the next. A goal's "slots" are the hours of this week.
// Next week reflects this week's until it is first painted over; from then on it is a calendar of
// its own, kept in the "nextweek" document:
//   { week: "2026-12-14", slots: { goalId: [{ day, start, end }] } }       (empty when there is none)
// where "week" is the Monday that begins it (a week runs Monday to Sunday). When that week starts, its calendar becomes this
// week's (rolledOver) and next week is again a copy of this one, until it is painted over. Weeks
// after next follow whatever calendar comes before them. No page access, so test_weeks.js can run
// it under Node; it uses the date helpers of plan-core.js, which the page loads first.

const NEXT_KEY = "nextweek";

// The Monday that begins the week a day ("YYYY-MM-DD") is in, and the one after.
const mondayOf = key => addDays(key, -((weekdayOf(key) + 6) % 7));
const nextMondayOf = key => addDays(mondayOf(key), 7);

// The goals with their hours taken from a next-week document: a goal it doesn't have has none.
const withNextWeek = (goals, next) => goals.map(g => ({ ...g, slots: (next.slots[g.id] || []).map(s => ({ ...s })) }));

// Whether a document holds a next week of its own.
const hasNextWeek = next => Boolean(next?.week && next.slots && typeof next.slots === "object");

// The goals and next-week document once the week it was made for has begun, as { goals, next }
// with next empty; null if that has not happened. "today" is "YYYY-MM-DD".
function rolledOver(goals, next, today) {
  if (!hasNextWeek(next) || next.week > mondayOf(today)) return null;
  return { goals: withNextWeek(goals || [], next), next: {} };
}

// The goals as they stand in the week a day is in: this week's hours, or next week's own, or (for
// later weeks) those that come before them.
function goalsFor(goals, next, key, today) {
  const rolled = rolledOver(goals, next, today);
  const now = rolled ? rolled.goals : goals || [];
  const upcoming = rolled ? null : next;
  return hasNextWeek(upcoming) && upcoming.week === mondayOf(key) && mondayOf(key) > mondayOf(today) ? withNextWeek(now, upcoming) : now;
}

// A next-week document holding the hours the goals have, for the week after "today"'s.
const nextWeekOf = (goals, today) => ({ week: nextMondayOf(today), slots: Object.fromEntries(goals.map(g => [g.id, g.slots.map(s => ({ ...s }))])) });

if (typeof module !== "undefined") module.exports = { NEXT_KEY, mondayOf, nextMondayOf, withNextWeek, hasNextWeek, rolledOver, goalsFor, nextWeekOf };
