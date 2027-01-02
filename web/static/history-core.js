// The history of the goals calendar. Each week's calendar is saved for good at the end of
// the week, at midnight after Sunday in the user's own time zone, but only if it differs
// from the week saved before. Once saved a week is never changed (the server refuses it). A
// week runs Monday to Sunday and is named by its Monday. The history document ("goal-history") is
//   { weeks: [{ week, savedOn, goals: [entry] }], draft: { week, goals }, info: { id: entry }, deleted: { id: day } }
// where an entry is { id, name, type, colour, state, slots: [[day, start, end]], started, metOn }
// and state is "inactive", "active" or "completed". The draft is the calendar as it
// stands, saved afresh whenever it changes during the week, and becoming a saved week when its
// week is over; "info" and "deleted"
// keep what is known of goals that have since been deleted. It is kept until the
// account is deleted. No page access, so test_history.js can run it.

const HISTORY_KEY = "goal-history";
const historyDay = date => [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(n => String(n).padStart(2, "0")).join("-");
const historyDate = key => { const [y, m, d] = key.split("-").map(Number); return new Date(y, m - 1, d); };

// The week a calendar belongs to if saved now: the one "now" is in, by the user's own clock, whose
// Monday names it. It is the week's until Sunday is over.
function periodOf(now) {
  return historyDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() - (now.getDay() + 6) % 7));
}

// The day a week's calendar is saved for good: its Sunday, at the end of the day.
function savedOnOf(week) {
  const start = historyDate(week);
  return historyDay(new Date(start.getFullYear(), start.getMonth(), start.getDate() + 6));
}

// A goal as it is kept in history. Only an active goal has hours on the calendar.
function entryOf(goal) {
  const state = goal.met ? "completed" : goal.inactive ? "inactive" : "active";
  const slots = state === "active" ? goal.slots.map(s => [s.day, s.start, s.end]).sort((a, b) => a[0] - b[0] || a[1] - b[1]) : [];
  return { id: goal.id, name: goal.name, type: goal.type || "Work", colour: goal.colour, state, slots,
    started: goal.activity?.[0]?.from ?? null, metOn: goal.metOn ?? null };
}

const sameCalendar = (a, b) => JSON.stringify(a.map(({ id, name, type, state, slots }) => [id, name, type, state, slots]))
  === JSON.stringify(b.map(({ id, name, type, state, slots }) => [id, name, type, state, slots]));

const emptyHistory = () => ({ weeks: [], draft: null, info: {}, deleted: {} });
const hasHours = entry => entry.slots.length > 0;

// Makes the draft a saved week, if it differs from the last one saved.
function finalize(history) {
  const { draft } = history;
  const last = history.weeks[history.weeks.length - 1];
  const wanted = last ? !sameCalendar(last.goals, draft.goals) : draft.goals.some(hasHours);
  if (!wanted) return history;
  const info = { ...history.info };
  for (const entry of draft.goals) info[entry.id] = entry;
  return { ...history, info, weeks: [...history.weeks, { week: draft.week, savedOn: savedOnOf(draft.week), goals: draft.goals }] };
}

// Brings the history up to date with the goals as they now are. Returns the
// history it was given if nothing needs saving.
function advance(history, goals, now) {
  if (!history && !goals.length) return history;
  let next = history?.weeks ? history : emptyHistory();
  const week = periodOf(now);
  // A clock set back never changes a later week: nothing is touched.
  if (next.draft && next.draft.week > week) return history;
  // The week is over: its calendar is saved for good, and only a new week's draft follows.
  if (next.draft && next.draft.week < week) next = finalize(next);
  const entries = goals.map(entryOf);
  if (!next.draft || next.draft.week !== week || JSON.stringify(next.draft.goals) !== JSON.stringify(entries)) {
    next = { ...next, draft: { week, goals: entries } };
  }
  return history && JSON.stringify(next) === JSON.stringify(history) ? history : next;
}

// A goal that is deleted is kept in the history only if it was ever given hours in
// a saved week. Returns the history it was given if it was not.
function forget(history, goal, today) {
  if (!history?.weeks?.some(w => w.goals.some(e => e.id === goal.id && hasHours(e)))) return history;
  return { ...history, info: { ...history.info, [goal.id]: entryOf(goal) }, deleted: { ...history.deleted, [goal.id]: today } };
}

const hoursOf = entry => entry.slots.reduce((sum, [, start, end]) => sum + end - start, 0) / 60;
const daysBetween = (from, to) => Math.round((historyDate(to) - historyDate(from)) / 86400000);

// How many weeks before "today"'s the history goes: to the earliest week gone by that has hours; 0 if it has none.
function weeksOfHistory(history, today) {
  const monday = periodOf(historyDate(today));
  const first = [...(history?.weeks || []), ...(history?.draft ? [history.draft] : [])]
    .filter(w => w.week < monday && w.goals.some(hasHours)).map(w => w.week).sort()[0];
  return first ? Math.round(daysBetween(first, monday) / 7) : 0;
}

// Each goal that was ever given hours in a saved week, oldest first: how it ended
// up, how long it took to meet, and the weeks in which its stage, name, type or
// hours changed.
// With "pending", the current week's calendar is included if it would be saved.
function timelines(history, pending = false) {
  const goals = new Map();
  const weeks = history?.weeks || [];
  const last = weeks[weeks.length - 1];
  const draft = history?.draft;
  const coming = pending && draft && (last ? !sameCalendar(last.goals, draft.goals) : draft.goals.some(hasHours));
  for (const { week, savedOn, goals: entries, pending } of coming ? [...weeks, { ...draft, savedOn: null, pending: true }] : weeks) {
    for (const entry of entries) {
      const line = goals.get(entry.id) || { id: entry.id, changes: [], everHours: false, first: week };
      const hours = hoursOf(entry);
      const before = line.changes[line.changes.length - 1];
      if (!before || before.state !== entry.state || before.hours !== hours || before.name !== entry.name || before.type !== entry.type) {
        line.changes.push({ week, savedOn, pending: Boolean(pending), state: entry.state, hours, name: entry.name, type: entry.type });
      }
      if (hasHours(entry)) line.everHours = true;
      line.entry = entry;
      goals.set(entry.id, line);
    }
  }
  return [...goals.values()].filter(line => line.everHours).map(line => {
    const deleted = history.deleted?.[line.id] || null;
    const unsaved = line.changes[line.changes.length - 1].pending;
    const known = deleted ? history.info[line.id] || line.entry : line.entry;
    const metWeek = line.changes.find(c => c.state === "completed");
    const metOn = known.metOn || (metWeek && metWeek.savedOn) || null;
    const started = known.started || line.first;
    return { id: line.id, name: known.name, type: known.type, colour: known.colour, state: known.state, deleted,
      started, metOn, exact: Boolean(known.metOn), unsaved, days: known.state === "completed" && metOn ? daysBetween(started, metOn) : null,
      changes: line.changes };
  });
}

if (typeof module !== "undefined") module.exports = { weeksOfHistory, HISTORY_KEY, periodOf, savedOnOf, entryOf, advance, forget, timelines };
