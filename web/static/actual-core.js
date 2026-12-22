// What was actually done, week by week, against what was intended. The intended calendar is
// the Goals page's (saved week by week in the goal history, history-core.js). The actual one is
// painted on the Plan page, in half hours, over the intended one, and kept per week in the
// "actuals" document, named by the week's Monday ("2026-12-07"); a week runs Monday to Sunday:
//   { "2026-12-06": { week, slots: [[goalId, day, start, end]], goals: { id: { name, colour } },
//                     life: [{ day, wake: {...}, sleep: {...} }], undo: [{ at, slots }, ...] } }
// A week starts as a copy of its intended calendar, so that later changes to the goals leave it
// as it was, and each stroke of paint is one step that can be undone. "life" is the wake and bed
// times of each day, planned and actual (the deferrals and when the user was up, from the
// "shifts" document of routine-core.js). No page access, so test_actual.js can run it under Node;
// it uses the date helpers of plan-core.js, mondayOf of weeks-core.js and routine-core.js, which the page loads first.

const ACTUAL_KEY = "actuals";
const ACTUAL_CELL = 30; // minutes
const UNDO_STEPS = 30;
const EDIT_LOG = 500; // strokes of paint kept in a week's log

// The intended calendar of a week, as [{ id, name, colour, slots: [[day, start, end]] }]. A week
// saved in the history is as saved; one after the last saved is the one before it, as the goals
// stand now if it is this week or later (the draft).
function intendedFor(history, goals, week) {
  const saved = (history?.weeks || []).filter(w => w.week <= week);
  const draft = history?.draft;
  if (draft && draft.week <= week) return fromEntries(draft.goals);
  if (!draft && !history?.weeks?.length) return fromGoals(goals);
  if (saved.length) return fromEntries(saved[saved.length - 1].goals);
  return [];
}

const fromEntries = entries => entries.filter(e => e.state === "active" && e.slots.length)
  .map(e => ({ id: e.id, name: e.name, colour: e.colour, slots: e.slots.map(s => [...s]) }));
const fromGoals = goals => goals.filter(g => !g.met && !g.inactive && g.slots.length)
  .map(g => ({ id: g.id, name: g.name, colour: g.colour, slots: g.slots.map(s => [s.day, s.start, s.end]) }));

// The current goals are the draft's up-to-date form, so for this week they are used as they stand.
function intendedNow(history, goals, week, today) {
  return week >= mondayOf(today) ? fromGoals(goals) : intendedFor(history, goals, week);
}

// A week's actual calendar as it is shown: the painted one, or else the intended one as it stands
// (which is what is taken to have happened until some of it is painted over).
function actualOf(actuals, week, intended) {
  const kept = actuals?.[week];
  if (kept) return { slots: kept.slots.map(s => [...s]), goals: kept.goals || {}, painted: true, undo: kept.undo?.length || 0 };
  const goals = Object.fromEntries(intended.map(g => [g.id, { name: g.name, colour: g.colour }]));
  return { slots: intended.flatMap(g => g.slots.map(([day, start, end]) => [g.id, day, start, end])), goals, painted: false, undo: 0 };
}

// Slots with the stretch [start, end) of a day given to a goal (null: to nothing). Whatever was
// there is cut away; the goal's own touching stretches join.
function paintSlots(slots, goalId, day, start, end) {
  const kept = slots.flatMap(([id, d, s, e]) => d !== day || e <= start || s >= end ? [[id, d, s, e]]
    : [s < start && [id, d, s, start], e > end && [id, d, end, e]].filter(Boolean));
  if (goalId) kept.push([goalId, day, start, end]);
  const out = [];
  for (const slot of kept.sort((a, b) => a[1] - b[1] || a[2] - b[2] || a[3] - b[3])) {
    const last = out[out.length - 1];
    if (last && last[0] === slot[0] && last[1] === slot[1] && last[3] >= slot[2]) last[3] = Math.max(last[3], slot[3]);
    else out.push([...slot]);
  }
  return out;
}

// Delaying the next goal, for when the user is in the flow of the one under way: the strokes of paint
// (as paintWeek takes them) that move the start of the next goal of a day, the one that starts after
// minute "now" (or the one that starts at minute "start", if given), "by" minutes later, its end staying as it is. Whatever came right up to that start,
// the goal under way or nothing, goes on for those minutes. Null if no goal starts later that day.
// "slots" is a week's [[goalId, day, start, end]].
function delayNext(slots, day, now, by = 30, start = null) {
  const today = slots.filter(s => s[1] === day);
  const next = today.filter(s => start === null ? s[2] > now : s[2] === start).sort((a, b) => a[2] - b[2])[0];
  if (!next) return null;
  const before = today.find(s => s[3] === next[2]);
  return { goalId: next[0], start: next[2], changes: [[before ? before[0] : null, day, next[2], Math.min(next[2] + by, next[3])]] };
}

// A change that puts back what was intended, not a goal's own id.
const RESTORE = "\u0000intended";

// Slots with the stretch [start, end) of a day put back as the intended calendar has it.
function restoreSlots(slots, intendedSlots, day, start, end) {
  let out = paintSlots(slots, null, day, start, end);
  for (const [id, d, s, e] of intendedSlots) {
    if (d === day && s < end && e > start) out = paintSlots(out, id, day, Math.max(s, start), Math.min(e, end));
  }
  return out;
}

const sameSlots = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// The actuals document after one stroke of paint: "changes" is [[goalId or null, day, start, end]].
// The first stroke of a week copies the intended calendar; each stroke keeps what it replaced, to
// undo. "names" says what the goals are called now, for a week to be read when they are gone.
// Unchanged if the strokes change nothing.
function paintWeek(actuals, week, intended, changes, names, life, at = Date.now()) {
  const now = actualOf(actuals, week, intended);
  let slots = now.slots;
  const intendedSlots = intended.flatMap(g => g.slots.map(([day, start, end]) => [g.id, day, start, end]));
  for (const [id, day, start, end] of changes) {
    slots = id === RESTORE ? restoreSlots(slots, intendedSlots, day, start, end) : paintSlots(slots, id, day, start, end);
  }
  if (sameSlots(slots, now.slots)) return actuals || {};
  const goals = { ...now.goals, ...Object.fromEntries(Object.entries(names).filter(([id]) => slots.some(s => s[0] === id))) };
  const undo = [...(actuals?.[week]?.undo || []), { at, slots: now.slots }].slice(-UNDO_STEPS);
  // Each stroke is also logged, for good (undoing it does not remove it): which dates it changed, and
  // the date it was made on, so that changes made on the day itself can be told (sameDayEdits).
  const dayOf = (list, d) => JSON.stringify(list.filter(s => s[1] === d));
  const dates = [1, 2, 3, 4, 5, 6, 0].map((d, i) => dayOf(slots, d) !== dayOf(now.slots, d) && addDays(week, i)).filter(Boolean);
  const edits = [...(actuals?.[week]?.edits || []), { at, on: keyOf(new Date(at)), dates }].slice(-EDIT_LOG);
  return { ...(actuals || {}), [week]: { week, slots, goals, life: life || actuals?.[week]?.life || [], undo, edits } };
}

// How many strokes of paint changed each date on that same date, { "2026-12-10": 3 }: hours changed
// as the day was under way, which means the day's goals were not being kept to as intended.
function sameDayEdits(record, more = []) {
  const counts = {};
  for (const { on, dates } of [...(record?.edits || []), ...more]) if (dates?.includes(on)) counts[on] = (counts[on] || 0) + 1;
  return counts;
}

// A change made to the goals' hours on the Goals page (dragging a block or its edges, painting,
// adding, removing), as a log entry { at, on, week, dates } for the "goal-edits" document, or null if
// no hours differ. "before" and "after" are { goalId: [{ day, start, end }] } for the week named
// by its Monday, "at" when it was made.
function goalEdit(before, after, week, at = Date.now()) {
  const mine = (slots, d) => JSON.stringify((slots || []).filter(s => s.day === d).map(s => [s.start, s.end]).sort());
  const ids = [...new Set([...Object.keys(before), ...Object.keys(after)])];
  const dates = [1, 2, 3, 4, 5, 6, 0].map((d, i) => ids.some(id => mine(before[id], d) !== mine(after[id], d)) && addDays(week, i)).filter(Boolean);
  return dates.length ? { at, on: keyOf(new Date(at)), week, dates } : null;
}

// The actuals document with the last stroke of a week taken back; unchanged if there is none.
function undoWeek(actuals, week) {
  const kept = actuals?.[week];
  if (!kept?.undo?.length) return actuals || {};
  const undo = kept.undo.slice(0, -1);
  return { ...actuals, [week]: { ...kept, slots: kept.undo[kept.undo.length - 1].slots.map(s => [...s]), undo } };
}

// Foresight: how many hours ahead the week's goals were planned, on average over its stretches of goal
// hours, each measured to its middle. Changes are logged by date, not by stretch, so a stretch counts as
// planned at the last change to its day made before its middle (later ones record what happened): a
// stroke of paint on that date ("record" is the week's actuals), or a change on the Goals page
// ("goalEdits") to that weekday, in this week or an earlier one, as hours repeat from week to week.
// Goals page changes made after the week was first painted don't reach it. Stretches with no change
// logged are left out; null if that is all of them.
function foresight(slots, week, record, goalEdits = []) {
  const painted = record?.edits || [];
  const frozen = painted[0]?.at ?? Infinity;
  const weekly = goalEdits.filter(e => e.week <= week && !(e.week === week && e.at > frozen));
  const leads = [];
  for (const [, day, start, end] of slots) {
    const date = addDays(week, [1, 2, 3, 4, 5, 6, 0].indexOf(day));
    const [y, mo, dd] = date.split("-").map(Number);
    const middle = new Date(y, mo - 1, dd, 0, (start + end) / 2).getTime();
    const times = [...painted.filter(e => e.dates?.includes(date)), ...weekly.filter(e => e.dates?.some(d => weekdayOf(d) === day))]
      .map(e => e.at).filter(at => at <= middle);
    if (times.length) leads.push((middle - Math.max(...times)) / 3600000);
  }
  return leads.length ? leads.reduce((a, b) => a + b, 0) / leads.length : null;
}

// Of some weeks, the one whose latest stroke of paint is the newest: what an undo takes back. Null if none.
function lastPainted(actuals, weeks) {
  const newest = week => actuals?.[week]?.undo?.at(-1)?.at ?? -1;
  const best = weeks.reduce((a, b) => newest(b) > newest(a) ? b : a, weeks[0]);
  return best && newest(best) >= 0 ? best : null;
}

// The hours given to each goal in a week's slots, { id: hours }.
function hoursByGoal(slots) {
  const hours = {};
  for (const [id, , start, end] of slots) hours[id] = (hours[id] || 0) + (end - start) / 60;
  return hours;
}

// The time spent on a goal, in minutes, as the Adjust time calendar has it (what was painted as done, and the intended hours
// where nothing was painted over them), from the day the goal became active to the end of day "until", and not past
// minute "now" of day "today".
function calendarMinutes(goal, history, goals, actuals, until, today, now) {
  const last = until < today ? until : today;
  const first = goal.activity?.[0]?.from || [history?.weeks?.[0]?.week, ...Object.keys(actuals || {}), mondayOf(last)].filter(Boolean).sort()[0];
  // A goal that is met stays on the weeks before it was.
  const all = goals.map(g => g.id === goal.id ? { ...g, met: false, inactive: false } : g);
  let minutes = 0;
  for (let week = mondayOf(first); week <= last; week = addDays(week, 7)) {
    for (const [id, day, start, end] of actualOf(actuals, week, intendedNow(history, all, week, today)).slots) {
      const date = addDays(week, [1, 2, 3, 4, 5, 6, 0].indexOf(day));
      if (id === goal.id && date >= first && date <= last) minutes += Math.max(0, (date === today ? Math.min(end, now) : end) - start);
    }
  }
  return minutes;
}

// Minutes of overlap between [a, b) and [c, d).
const overlap = (a, b, c, d) => Math.max(0, Math.min(b, d) - Math.max(a, c));

// The share (0 to 1) of a week's waking hours that its slots cover. "life" is lifeOf's list; a day's
// waking hours run from when the user was up (or the planned wake time) to bed time, which may be
// past midnight. Null if there are no waking hours.
function wakingCover(slots, life) {
  let waking = 0, covered = 0;
  for (const d of life) {
    const time = p => p.heard || (p.by ? laterBy(p.planned, p.by) : p.planned);
    const up = timeMinutes(time(d.wake));
    let bed = timeMinutes(time(d.sleep));
    if (bed <= up) bed += 1440;
    waking += bed - up;
    // Slots of one goal never overlap each other, so their minutes add up.
    for (const [, day, start, end] of slots) if (day === d.day) covered += overlap(start, end, up, bed);
  }
  return waking ? covered / waking : null;
}

// How much of a week's goal time (the slots, up to "now") was filled, { minutes, of }: with time on web
// content linked to the goal in whose slot it fell, and with tasks that were done in the slot (a task is
// taken to belong to the goal whose slot it was in). "spans" is [{ url, start, end }] (ms) from the
// extension; a span belongs to the goal whose web resource fits its address best (belongs, usage-core.js).
// "goals" is [{ id, videos }] and "tasks" the calendar's tasks (plan-core.js). Time that is both is counted once.
function filledTime(week, slots, goals, spans, tasks = [], now = Date.now()) {
  const owned = spans.map(span => {
    let owner = null, score = 0;
    for (const g of goals) for (const r of g.videos || []) { const b = belongs(r, span.url); if (b > score) { owner = g.id; score = b; } }
    return { ...span, owner };
  }).filter(s => s.owner);
  let filled = 0, of = 0;
  for (const [id, day, start, end] of slots) {
    const date = addDays(week, [1, 2, 3, 4, 5, 6, 0].indexOf(day));
    const [y, mo, dd] = date.split("-").map(Number);
    const at = m => new Date(y, mo - 1, dd, 0, m).getTime();
    const from = at(start), to = Math.min(at(end), now);
    if (to <= from) continue;
    of += to - from;
    const spots = owned.filter(s => s.owner === id).map(s => [s.start, s.end]);
    for (const o of dayPlan(tasks.filter(t => !kindOf(t)), date)) {
      if (!o.time || !o.done) continue;
      const m = timeMinutes(o.time);
      spots.push([at(m), at(m + o.length)]);
    }
    // The stretches inside the slot, joined where they overlap.
    let last = from;
    for (const [s, e] of spots.map(([s, e]) => [Math.max(s, from), Math.min(e, to)]).filter(([s, e]) => e > s).sort((x, y) => x[0] - y[0])) {
      if (e > last) { filled += e - Math.max(s, last); last = e; }
    }
  }
  return { minutes: Math.round(filled / 60000), of: Math.round(of / 60000) };
}

// The wake and bed time of each day of a week, planned and actual, for keeping with the week:
// [{ day, date, wake: { planned, by, heard, deferrals }, sleep: { ... } }]. "planned" is the time
// the routine sets, "by" the minutes deferred, "heard" the time of day the user was up (or getting
// ready for bed), and "deferrals" the times of day each deferral was asked for.
function lifeOf(routine, shifts, week) {
  const saved = routineOf(routine);
  return [1, 2, 3, 4, 5, 6, 0].map((day, i) => {
    const date = addDays(week, i), record = shifts?.[date] || {};
    const part = (kind, planned) => ({ planned, by: record[kind]?.by || 0, heard: record[kind]?.heard || null,
      deferrals: (record[kind]?.deferrals || []).map(d => d.at) });
    return { day, date, wake: part("wake", record.moved?.wake || profileOn(saved, day).wake), sleep: part("sleep", record.moved?.sleep || saved.bed) };
  });
}

// Actuals saved when weeks began on Sunday are named by that Sunday. They are moved to weeks that
// begin on Monday: the Sunday goes to the week before, the rest of the days to the one after. The same
// object if there are none. (The wake and bed times are brought up to date by refreshLife; the steps
// to undo are dropped.)
function mondayWeeks(actuals) {
  const old = Object.keys(actuals || {}).filter(week => weekdayOf(week) === 0);
  if (!old.length) return actuals;
  const next = Object.fromEntries(Object.entries(actuals).filter(([week]) => !old.includes(week)));
  const put = (week, slots, goals, day) => {
    const kept = next[week] || { week, slots: [], goals: {}, life: [], undo: [] };
    const others = kept.slots.filter(s => day === null ? false : s[1] !== day);
    next[week] = { ...kept, slots: day === null ? [...kept.slots, ...slots] : [...others, ...slots], goals: { ...kept.goals, ...goals }, undo: [] };
  };
  for (const sunday of old) {
    const { slots, goals } = actuals[sunday];
    // The Sunday on its own: it is the end of the week before; the other days begin the next.
    put(addDays(sunday, -6), slots.filter(s => s[1] === 0), goals, 0);
    put(addDays(sunday, 1), slots.filter(s => s[1] !== 0), goals, null);
  }
  for (const week of Object.keys(next)) next[week] = { ...next[week], slots: next[week].slots.sort((a, b) => a[1] - b[1] || a[2] - b[2]) };
  return next;
}

// The actuals with each painted week's wake and bed times brought up to date with the "shifts"
// document, since the user may be up (and say so) after the week was painted. The same object if
// nothing changes.
function refreshLife(actuals, routine, shifts) {
  let next = actuals;
  for (const [week, kept] of Object.entries(actuals || {})) {
    const life = lifeOf(routine, shifts, week);
    if (JSON.stringify(life) !== JSON.stringify(kept.life)) next = { ...next, [week]: { ...kept, life } };
  }
  return next;
}

// A day's wake and bed time in words: "Up 06:12 (planned 05:30, deferred 30 min)". The time is when
// the user was up (or getting ready for bed) if known, else the time the routine now sets.
function lifeText(day) {
  const say = (name, p) => {
    const time = p.heard || (p.by ? laterBy(p.planned, p.by) : p.planned);
    const notes = [time !== p.planned && `planned ${p.planned}`, p.by && `deferred ${p.by} min`].filter(Boolean);
    return `${name} ${time}${notes.length ? ` (${notes.join(", ")})` : ""}`;
  };
  return `${say("Up", day.wake)}; ${say("To bed", day.sleep)}`;
}

if (typeof module !== "undefined") module.exports = { delayNext, goalEdit, sameDayEdits, RESTORE, ACTUAL_KEY, ACTUAL_CELL, intendedFor, intendedNow, actualOf, paintSlots, paintWeek, undoWeek, hoursByGoal, calendarMinutes, wakingCover, foresight, filledTime, lastPainted, lifeOf, refreshLife, mondayWeeks, lifeText };
