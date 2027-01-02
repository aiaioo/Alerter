// The goals calendar for this week and for the next. A goal's "slots" are the hours of this week.
// Next week is empty until hours are painted on it, or this week's are carried over to it; they are
// kept in the "nextweek" document:
//   { week: "2026-12-14", slots: { goalId: [{ day, start, end }] } }
// where "week" is the Monday that begins it (a week runs Monday to Sunday). When that week starts, its
// calendar becomes this week's (rolledOver), and the document is made afresh, empty, for the week after.
// Nothing is carried from one week to the next unless asked for, so weeks after next are empty. No page
// access, so test_weeks.js can run it under Node; it uses the date helpers of plan-core.js, which the
// page loads first.

const NEXT_KEY = "nextweek";

// The Monday that begins the week a day ("YYYY-MM-DD") is in, and the one after.
const mondayOf = key => addDays(key, -((weekdayOf(key) + 6) % 7));
const nextMondayOf = key => addDays(mondayOf(key), 7);

// The goals with their hours taken from a next-week document: a goal it doesn't have has none.
const withNextWeek = (goals, next) => goals.map(g => ({ ...g, slots: (next.slots[g.id] || []).map(s => ({ ...s })) }));

// Whether a document holds a next week of its own.
const hasNextWeek = next => Boolean(next?.week && next.slots && typeof next.slots === "object");

// The goals and next-week document once a new week has begun, as { goals, next }, with the goals
// holding the hours planned for this week (none, if it was not planned) and next a week still empty;
// null if no new week has begun. Where there is no document yet, the goals' hours are taken to be this
// week's, and it is made so that they are not carried into the next. "today" is "YYYY-MM-DD".
function rolledOver(goals, next, today) {
  const monday = mondayOf(today), fresh = { week: nextMondayOf(today), slots: {} };
  if (!hasNextWeek(next)) return goals?.length ? { goals, next: fresh } : null;
  if (next.week > monday) return null;
  return { goals: withNextWeek(goals || [], next.week === monday ? next : fresh), next: fresh };
}

// The goals as they stand in the week a day is in: this week's hours (or those of a week gone by, as
// this week's), next week's as planned, and none for weeks that are not.
function goalsFor(goals, next, key, today) {
  const rolled = rolledOver(goals, next, today);
  const now = rolled ? rolled.goals : goals || [];
  if (mondayOf(key) <= mondayOf(today)) return now;
  const upcoming = rolled ? rolled.next : next;
  return withNextWeek(now, hasNextWeek(upcoming) && upcoming.week === mondayOf(key) ? upcoming : { slots: {} });
}

// A next-week document holding the hours the goals have, for the week after "today"'s.
const nextWeekOf = (goals, today) => ({ week: nextMondayOf(today), slots: Object.fromEntries(goals.map(g => [g.id, g.slots.map(s => ({ ...s }))])) });

// The goals marked as a week's priorities, in the "priorities" document: { weeks: { Monday: [goalId] } }.
// Like the hours, they are not carried from one week to the next.
const PRIORITY_KEY = "priorities";
const prioritiesOf = (doc, week) => doc?.weeks?.[week] || [];

// The document with a goal made a priority of a week, or no longer one; the same document if it already is as asked.
function withPriority(doc, week, id, on) {
  const ids = prioritiesOf(doc, week);
  if (ids.includes(id) === on) return doc;
  return { ...doc, weeks: { ...doc?.weeks, [week]: on ? [...ids, id] : ids.filter(other => other !== id) } };
}

// The goals that were priorities in any week before "week", by id, each once.
const pastPriorities = (doc, week) =>
  [...new Set(Object.keys(doc?.weeks || {}).filter(earlier => earlier < week).flatMap(earlier => doc.weeks[earlier]))];

// How many weeks before "today"'s the earliest week with priorities is; 0 if no week gone by has any.
function weeksOfPriorities(doc, today) {
  const monday = mondayOf(today);
  const first = Object.keys(doc?.weeks || {}).filter(week => week < monday && doc.weeks[week].length).sort()[0];
  return first ? Math.round((Date.parse(monday) - Date.parse(first)) / (7 * 86400000)) : 0;
}

if (typeof module !== "undefined") module.exports = { pastPriorities, weeksOfPriorities, PRIORITY_KEY, prioritiesOf, withPriority, NEXT_KEY, mondayOf, nextMondayOf, withNextWeek, hasNextWeek, rolledOver, goalsFor, nextWeekOf };
