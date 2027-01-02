// Dates and repeats for the Plan page. Dates are "YYYY-MM-DD" and times "HH:MM",
// both local. No page access here, so test_plan.js can run it under Node.

const REPEATS = {
  once: "Just once", daily: "Every day", weekdays: "Monday to Friday", weekends: "Weekends",
  weekly: "Every week", twice: "Twice a week", thrice: "Thrice a week", four: "Four times a week",
  five: "Five times a week", six: "Six times a week",
  monthly: "Every month", nthweekday: "Every month, on the same weekday (such as the second Saturday)", quarterly: "Every 3 months", yearly: "Every year",
};

// Several times a week is that many weekly places, first set these days apart.
const SPREAD = { twice: [0, 3], thrice: [0, 2, 4], four: [0, 1, 3, 4],
  five: [0, 1, 2, 3, 4], six: [0, 1, 2, 3, 4, 5] };

const pad = n => String(n).padStart(2, "0");
const keyOf = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
// Noon, so that daylight saving changes never shift the day.
const dateOf = key => { const [y, m, d] = key.split("-").map(Number); return new Date(y, m - 1, d, 12); };
const addDays = (key, n) => { const d = dateOf(key); d.setDate(d.getDate() + n); return keyOf(d); };
const weekdayOf = key => dateOf(key).getDay();
const minutesOf = time => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
const timeOf = minutes => `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
const daysInMonth = (y, m) => new Date(y, m + 1, 0).getDate();

// The same day n months on, or the last day of a month too short to have it.
function addMonths(key, n) {
  const from = dateOf(key);
  const to = new Date(from.getFullYear(), from.getMonth() + n, 1, 12);
  to.setDate(Math.min(from.getDate(), daysInMonth(to.getFullYear(), to.getMonth())));
  return keyOf(to);
}

// A task is { id, title, repeat, length, due, dueTime, done, places }. Each of
// its places on the calendar is { id, date, time, length, moved, done }; for a
// repeating task a place is the start of one series. "added" is when it was put there (ms).
const placeAt = (task, date, time, id) => ({ id, date, time, length: task.length, moved: {}, done: {}, added: Date.now() });

// Whether the place's pattern lands on this day, ignoring moved occurrences.
function fallsOn(repeat, place, key) {
  if (key < place.date) return false;
  if (repeat === "once") return key === place.date;
  if (repeat === "daily") return true;
  if (repeat === "weekdays") return weekdayOf(key) % 6 !== 0;
  if (repeat === "weekends") return weekdayOf(key) % 6 === 0;
  if (repeat === "weekly" || repeat in SPREAD) return weekdayOf(key) === weekdayOf(place.date);
  if (repeat === "nthweekday") {
    // The same weekday of the month, and the same one of them: the second Saturday, say.
    const week = k => Math.ceil(dateOf(k).getDate() / 7);
    return weekdayOf(key) === weekdayOf(place.date) && week(key) === week(place.date);
  }
  const a = dateOf(place.date), b = dateOf(key);
  const months = (b.getFullYear() - a.getFullYear()) * 12 + b.getMonth() - a.getMonth();
  const every = { monthly: 1, quarterly: 3, yearly: 12 }[repeat];
  return months % every === 0 && addMonths(place.date, months) === key;
}

// What the task puts on a day. "orig" names the occurrence even after it moves.
function occurrences(task, key) {
  return task.places.flatMap(place => {
    const found = fallsOn(task.repeat, place, key) && !place.moved[key]
      ? [{ orig: key, time: place.time, length: place.length }] : [];
    for (const [orig, to] of Object.entries(place.moved)) {
      if (to.date === key) found.push({ orig, time: to.time, length: to.length ?? place.length });
    }
    // A one-time task is done as a whole; a repeat, one occurrence at a time.
    const done = orig => task.repeat === "once" ? Boolean(task.done) : Boolean(place.done[orig]);
    return found.map(o => ({ ...o, task, place, date: key, done: done(o.orig) }));
  });
}

// Timed things in order, after the ones with no time.
const dayPlan = (tasks, key) => tasks.flatMap(t => occurrences(t, key))
  .sort((a, b) => (a.time || "").localeCompare(b.time || ""));

// Events coming up, to tell of: those from tomorrow to DAYS_AHEAD days off, the soonest first. Not those repeating by
// the day or the week, nor birthdays and such, nor what is done, nor what "wanted" refuses.
const DAYS_AHEAD = 7;
const SELDOM = ["once", "monthly", "nthweekday", "quarterly", "yearly"];
function upcomingWarnings(tasks, today, wanted = () => true) {
  const events = tasks.filter(t => SELDOM.includes(t.repeat) && !kindOf(t));
  return Array.from({ length: DAYS_AHEAD }, (_, i) => i + 1).flatMap(days => dayPlan(events, addDays(today, days))
    .filter(o => !o.done && wanted(o))
    .map(o => ({ ...o, days })));
}

// Where to look for a task: its first occurrence from today on, or failing that
// the latest day it was put.
function nextOccurrence(task, today) {
  if (!task.places.length) return null;
  for (let i = 0, key = today; i <= 366; i++, key = addDays(key, 1)) {
    const [found] = dayPlan([task], key);
    if (found) return found;
  }
  // Further off than a year, or all in the past.
  const dates = task.places.map(p => p.date).sort();
  return dayPlan([task], dates.find(d => d > today) ?? dates[dates.length - 1])[0] ?? null;
}

const sameOccurrence = (a, b) => a.date === b.date && a.place.id === b.place.id && a.orig === b.orig;

// The occurrence to show after "last". A one-time task goes round all its places;
// a repeat carries on into the future.
function showAfter(task, today, last) {
  if (!last) return nextOccurrence(task, today);
  if (task.repeat === "once") {
    const all = [...new Set(task.places.map(p => p.date))].sort().flatMap(d => dayPlan([task], d));
    const i = all.findIndex(o => sameOccurrence(o, last));
    return i < 0 ? nextOccurrence(task, today) : all[(i + 1) % all.length];
  }
  const sameDay = dayPlan([task], last.date);
  const i = sameDay.findIndex(o => sameOccurrence(o, last));
  if (i >= 0 && i + 1 < sameDay.length) return sameDay[i + 1];
  return nextOccurrence(task, addDays(last.date, 1));
}

// The first day from "date" on which a series started then would show: weekend
// and weekday repeats skip the others.
function firstDay(repeat, date) {
  while (!fallsOn(repeat, { date }, date)) date = addDays(date, 1);
  return date;
}

// Adds the task to the calendar, keeping the places it already has. Something
// new that happens several times a week starts with that many places.
function addPlace(task, date, time, newId) {
  date = firstDay(task.repeat, date);
  if (task.places.some(p => p.date === date && p.time === time)) return task;
  const dates = ((!task.places.length && SPREAD[task.repeat]) || [0]).map(n => addDays(date, n));
  return { ...task, places: [...task.places, ...dates.map(d => placeAt(task, d, time, newId()))] };
}

const changePlace = (task, id, change) => ({ ...task, places: task.places.map(p => p.id === id ? change(p) : p) });

// Moves a whole series (or a one-time place) to a new day and time.
const movePlace = (task, id, date, time) => changePlace(task, id, p => ({ ...p, date, time, moved: {}, added: Date.now() }));

// Moves just one occurrence of a series. A date of null skips it.
const moveOne = (task, id, orig, date, time, length) => changePlace(task, id, p =>
  ({ ...p, moved: { ...p.moved, [orig]: { date, time, length: length ?? p.moved[orig]?.length } } }));

// A one-time task that is done keeps the day it was ("doneOn"), which tells the Goal Shepherd when its goal last moved on.
function withDone(task, id, orig, value) {
  if (task.repeat === "once") {
    const { doneOn, ...rest } = task;
    return value ? { ...rest, done: true, doneOn: task.done && doneOn ? doneOn : keyOf(new Date()) } : { ...rest, done: false };
  }
  return changePlace(task, id, p => {
    const done = { ...p.done };
    if (value) done[orig] = true;
    else delete done[orig];
    return { ...p, done };
  });
}

// Brings a task saved with a single day and time up to date.
function upgrade(task, newId) {
  if (task.places) return task;
  const { date, time, days, moved = {}, done = {}, ...rest } = task;
  const next = { ...rest, due: null, dueTime: null, done: task.repeat === "once" && Object.keys(done).length > 0, places: [] };
  if (!date) return next;
  const paired = task.repeat === "weekly" || task.repeat === "twice";
  const weekdays = paired && days?.length ? days : [null];
  next.places = weekdays.map((day, i) => {
    const start = day === null ? date : addDays(date, (day - weekdayOf(date) + 7) % 7);
    // Moves and ticks go with the weekday they belonged to.
    const mine = object => Object.fromEntries(Object.entries(object).filter(([orig]) =>
      day === null || weekdayOf(orig) === day || (i === 0 && !days.includes(weekdayOf(orig)))));
    return { id: newId(), date: start, time, length: task.length, moved: mine(moved), done: task.repeat === "once" ? {} : mine(done) };
  });
  return next;
}

// The goals a task or event can be put under, as [{ value, label }], the first being "no goal": the active ones, and the one it is
// already under even if that goal is met, paused or gone.
function goalChoices(goals, task) {
  const list = (goals || []).filter(g => (!g.met && !g.inactive) || g.id === task.goal).map(g => ({ value: g.id, label: g.name }));
  const gone = task.goal && !list.some(o => o.value === task.goal) ? [{ value: task.goal, label: "A goal that is gone" }] : [];
  return [{ value: "", label: "No goal" }, ...list, ...gone];
}

// The goal whose hours a task sits on, when that is not the goal it is for: the one with the most of its time between "start"
// and "end", if that is at least half of it and the task's own goal ("mine", if it has one) has less than half. "areas" are
// the goals' hours that day, [{ id, start, end }]; "related" tells a goal and its sub-goals, which count as one. Else null.
function goalUnder(mine, areas, start, end, related = (a, b) => a === b) {
  const held = new Map();
  for (const a of areas) held.set(a.id, (held.get(a.id) || 0) + Math.max(0, Math.min(a.end, end) - Math.max(a.start, start)));
  const half = (end - start) / 2;
  if (mine && [...held].some(([id, minutes]) => minutes >= half && related(mine, id))) return null;
  const [most] = [...held].sort((a, b) => b[1] - a[1]);
  return most && most[1] > 0 && most[1] >= half ? most[0] : null;
}

// Whether an event copied from Google is still at the day and time Google gave it. One that
// has been moved here stops following Google's day and time, and is not deleted with it.
function inSync(task) {
  const seen = task.gcalSeen;
  // A series is as it was made, with only the skips made for it, and none made here.
  if (seen?.series) {
    return JSON.stringify(task.places.map(p => [p.date, p.time || null, p.length])) === seen.sync
      && task.places.every(p => Object.values(p.moved).every(m => m.auto));
  }
  const [place] = task.places;
  return Boolean(seen && task.places.length === 1 && place.date === seen.date && (place.time || null) === (seen.time || null) && place.length === seen.length);
}

// The tasks nearest in time first: those still to come, soonest first, then those that
// have gone by, the latest first, then those not on the calendar, in the order given.
function byProximity(tasks, today) {
  const rows = tasks.map((task, i) => {
    const at = nextOccurrence(task, today);
    return { task, i, when: at ? `${at.date} ${at.time || "00:00"}` : null, past: at ? at.date < today : false };
  });
  const rank = r => (r.when === null ? 2 : r.past ? 1 : 0);
  return rows.sort((a, b) => rank(a) - rank(b) || (rank(a) === 0 ? a.when.localeCompare(b.when) : rank(a) === 1 ? b.when.localeCompare(a.when) : 0) || a.i - b.i).map(r => r.task);
}

// The series an event belongs to, from its event ID: one of a recurring event reads
// "SERIESID_YYYYMMDD[THHMMSSZ] calendar" once decoded. "" if it is not one of a series.
function seriesOf(eid) {
  try {
    const text = atob(decodeURIComponent(String(eid || "")).replace(/-/g, "+").replace(/_/g, "/"));
    return text.match(/^(\S+?)_\d{8}(?:T\d{6}Z)?\s/)?.[1] || "";
  } catch { return ""; }
}

// The repeat that best fits the days an event was seen on (at least two, sorted): the one
// that puts it on all of them with the fewest other days between the first and the last,
// and not on many days it was not seen on (some may have been deleted, or not yet seen).
// Gives { repeat, places, days } with the days the pattern gives in that time, or null.
const SERIES_REPEATS = ["weekly", "twice", "thrice", "four", "five", "six", "weekdays", "weekends", "daily", "monthly", "nthweekday", "quarterly", "yearly"];
function fitRepeat(dates, length = 60) {
  const first = dates[0], last = dates[dates.length - 1];
  if (dates.length < 2 || addDays(first, 400) < last) return null;
  const seen = new Set(dates);
  let best = null;
  for (const repeat of SERIES_REPEATS) {
    // A pattern of several days a week starts on the first of them, which may be before the first one seen.
    for (const back of repeat in SPREAD ? [0, 1, 2, 3, 4, 5, 6] : [0]) {
      const start = addDays(first, -back);
      if (firstDay(repeat, start) !== start) continue;
      const task = addPlace({ repeat, length, places: [] }, start, null, () => "");
      const days = [];
      for (let day = first; day <= last; day = addDays(day, 1)) if (task.places.some(p => fallsOn(repeat, p, day))) days.push(day);
      if (dates.some(d => !days.includes(d)) || dates.length / days.length < 0.75) continue;
      if (!best || days.length < best.days.length) best = { repeat, places: task.places, days };
      break;
    }
  }
  return best;
}

// Copies events seen on Google Calendar into tasks. Each becomes a one-time task
// that remembers its key ("gcal") and what Google last said ("gcalSeen"). An event
// already copied is changed only if Google's version has changed since, so edits
// made here stay; one that was deleted here, and so is in "imported", is not copied
// again. Past events are left out. Gives { tasks, imported, count }.
function importEvents(tasks, events, imported, newId, today) {
  const done = new Set(imported);
  let count = 0;
  let removed = 0;
  // Events are the same if they have the same name, day and time, whatever
  // calendar they came from: holidays are often listed by several.
  const sameAs = (title, date, time) => `${cleanTitle(title).toLowerCase()}|${date}|${time || ""}`;
  // Tasks copied before from the same event twice lose the later one, if it was never edited.
  const untouched = t => t.title === t.gcalSeen?.title && !t.done && t.places.length === 1;
  const firstOf = new Map();
  let deleted = 0;
  const kept = tasks.filter(t => {
    if (!t.gcal || !t.gcalSeen) return true;
    // Copied from a draft with no name, or one read wrongly: not a real event.
    if (untitled(t.gcalSeen.title) && untouched(t)) return removed++, false;
    const sig = sameAs(t.gcalSeen.title, t.gcalSeen.date, t.gcalSeen.time);
    if (!firstOf.has(sig)) return firstOf.set(sig, t.gcal) && true;
    if (!untouched(t)) return true;
    removed++;
    return false;
  });
  // The same list, if nothing was removed, so that callers can tell nothing changed.
  let next = removed ? kept : tasks;
  // The ones with details first, so that they are the copy that is kept.
  // A recurring event is one event with the recurrence on it, not one for each time it is seen.
  // Birthdays, anniversaries and festivals are listed apart, so they are left alone.
  const family = new Map();
  for (const [key, e] of Object.entries(events)) {
    // An entry saved before the event ID was kept as its own field still has it in its key.
    const own = e.eid || key.split("@")[0];
    // A Google task that repeats is listed once for each time, each under an ID of its own: they are told apart by name.
    const id = seriesOf(own) || (/^tasks_/.test(own) && !e.time ? `task:${cleanTitle(e.title || "").toLowerCase()}` : "");
    if (!id || untitled(cleanTitle(e.title || "")) || kindOf({ title: cleanTitle(e.title || ""), gcal: key })) continue;
    if (!family.has(id)) family.set(id, []);
    family.get(id).push([key, e]);
  }
  const collapsed = new Set();
  for (const [id, members] of family) {
    const seriesKey = `series|${id}`;
    // One that has been given a kind by hand is left as it is.
    if (members.some(([key]) => next.some(t => t.gcal === key && t.kind !== undefined))) continue;
    const live = members.filter(([, e]) => !e.gone).sort(([, a], [, b]) => a.date.localeCompare(b.date));
    let task = next.find(t => t.gcal === seriesKey);
    const first = live[0]?.[1];
    const same = live.length >= 2 && live.every(([, e]) => cleanTitle(e.title) === cleanTitle(first.title) && (e.time || "") === (first.time || "") && e.length === first.length);
    const fit = same ? fitRepeat([...new Set(live.map(([, e]) => e.date))], Math.round(first.length / 15) * 15 || 60) : null;
    if (!fit && !task) continue;
    members.forEach(([key]) => collapsed.add(key));
    // Every time of it gone from Google: the series goes, unless it was changed or finished here.
    if (!live.length) {
      if (task && inSync(task) && !task.done) {
        next = next.filter(t => t !== task);
        done.delete(seriesKey);
        deleted++;
      }
      continue;
    }
    // One made for each time before is taken off, unless it was changed here; its day is then left out of the series.
    const keptDays = new Set();
    const old = next.filter(t => members.some(([key]) => key === t.gcal));
    for (const t of old) {
      if (untouched(t) && inSync(t)) next = next.filter(x => x !== t);
      else t.places.forEach(p => keptDays.add(p.date));
    }
    if (!fit && !task) continue;
    const title = cleanTitle(first.title);
    const time = first.time || null;
    const length = Math.max(15, Math.min(Math.round(first.length / 15) * 15, 480, time ? 1440 - minutesOf(time) : 480));
    const details = first.details || null;
    if (!task) {
      if (done.has(seriesKey)) continue; // deleted here
      task = { id: newId(), title, repeat: fit.repeat, length, due: null, dueTime: null, done: false, places: [], details, ...meetingFields(details), origin: "google", gcal: seriesKey, gcalSeen: {} };
      task.places = fit.places.map(p => ({ ...placeAt(task, p.date, time, newId()), length }));
      done.add(seriesKey);
      count++;
      next = [...next, task];
    } else if (fit && inSync(task) && (task.repeat !== fit.repeat || task.title !== title)) {
      // Google's series changed and it was not changed here: it follows.
      const changed = { ...task, title, repeat: fit.repeat, length };
      changed.places = fit.places.map(p => ({ ...placeAt(changed, p.date, time, newId()), length }));
      next = next.map(t => t === task ? (task = changed) : t);
    }
    // The days of the pattern with no time of it in Google are left out, and so are the days of
    // times changed here; skips made here are kept.
    const liveDays = new Set(live.map(([, e]) => e.date));
    const [from, to] = [live[0][1].date, live[live.length - 1][1].date];
    const skip = {};
    for (let day = from; day <= to; day = addDays(day, 1)) {
      if (task.places.some(p => fallsOn(task.repeat, p, day)) && (!liveDays.has(day) || keptDays.has(day))) skip[day] = { date: null, time: null, auto: true };
    }
    const skipped = task.places.map(p => ({ ...p, moved: { ...Object.fromEntries(Object.entries(p.moved).filter(([, m]) => !m.auto)), ...skip } }));
    const seen = { title, date: task.places[0].date, time, length, details, series: true,
      sync: JSON.stringify(task.places.map(p => [p.date, p.time || null, p.length])) };
    const updated = { ...task, places: skipped, gcalSeen: seen };
    if (JSON.stringify(updated) !== JSON.stringify(task)) next = next.map(t => t === task ? updated : t);
  }

  // Deleted ones first, so that another copy of the same event is then taken up in their place.
  const sorted = Object.entries(events).sort(([ka, a], [kb, b]) => Boolean(b.gone) - Boolean(a.gone) || Boolean(b.details) - Boolean(a.details) || ka.localeCompare(kb));
  for (const [key, e] of sorted) {
    if (collapsed.has(key)) continue;
    // Deleted from Google Calendar: it goes from here too, unless it was moved or finished here, or is a birthday or anniversary.
    if (e.gone) {
      const old = next.find(t => t.gcal === key);
      // Birthdays and anniversaries are kept for good, so they are never taken off.
      if (old && e.date >= today && inSync(old) && !old.done && !OCCASION_KINDS.includes(kindOf(old))) {
        next = next.filter(t => t !== old);
        done.delete(key);
        for (const [sig, owner] of firstOf) if (owner === key) firstOf.delete(sig);
        deleted++;
      }
      continue;
    }
    const title = cleanTitle(e.title);
    if (e.date < today || !title || untitled(title)) continue;
    const time = e.time || null;
    const sig = sameAs(title, e.date, time);
    // The same event under another key, already copied: this one is a duplicate.
    if (firstOf.has(sig) && firstOf.get(sig) !== key) {
      // Google may list one event twice, with the fuller details on one: the copied task takes those.
      const owner = next.find(t => t.gcal === firstOf.get(sig));
      // Replaced when this copy says more, or when it is the copy the details came from and has changed.
      const json = d => JSON.stringify(d ?? null);
      const from = owner && (owner.detailsFrom ? owner.detailsFrom === key : json(owner.details) !== json(owner.gcalSeen?.details));
      if (owner && (richness(e.details) > richness(owner.details) || (from && json(e.details) !== json(owner.details)))) {
        const better = fillMeeting({ ...owner, details: e.details, detailsFrom: key }, e.details);
        next = next.map(t => t === owner ? better : t);
      }
      continue;
    }
    firstOf.set(sig, key);
    const length = Math.max(15, Math.min(Math.round(e.length / 15) * 15, 480, time ? 1440 - minutesOf(time) : 480));
    const details = e.details || null;
    const seen = { title, date: e.date, time, length, details };
    let old = next.find(t => t.gcal === key);
    if (old) {
      // Fields that are empty are filled in from what Google says; ones filled in here are kept.
      const filled = fillMeeting(old.origin ? old : { ...old, origin: "google" }, e.details);
      if (filled !== old) next = next.map(t => t === old ? (old = filled) : t);
      const was = old.gcalSeen || {};
      // A name copied with "All day" on it is tidied if it was never edited.
      const rename = untouched(old) && old.title !== title;
      const sameEvent = cleanTitle(was.title || "") === title && ["date", "time", "length"].every(f => was[f] === seen[f]);
      const sameDetails = JSON.stringify(was.details ?? null) === JSON.stringify(details);
      if (sameEvent && sameDetails && !rename) continue;
      const [place] = old.places;
      // An event moved here no longer follows Google's day and time. It still takes
      // a new name from Google, if the name was not changed here.
      const follows = inSync(old);
      const retitled = old.title === was.title ? title : old.title;
      // Only the details changed: what was edited here is left as it is.
      next = next.map(t => t !== old ? t : sameEvent ? { ...old, title: rename ? title : old.title, details, gcalSeen: seen }
        : !follows ? { ...old, title: retitled, details, gcalSeen: seen }
        : { ...old, title, length, details, gcalSeen: seen,
          places: place ? [{ ...place, date: e.date, time, length, moved: {}, ...(place.date !== e.date && { added: Date.now() }) }] : old.places });
    } else if (!done.has(key)) {
      const task = { id: newId(), title, repeat: "once", length, due: null, dueTime: null, done: false, places: [], details, ...meetingFields(details), origin: "google", gcal: key, gcalSeen: seen };
      next = [...next, { ...task, places: [placeAt(task, e.date, time, newId)] }];
      done.add(key);
      count++;
    }
  }
  return { tasks: next, imported: [...done], count, removed, deleted };
}

// The fields an event keeps about who, where and how it is held, so that they can be
// edited here and used when meetings are scheduled with others: "where" (a place),
// "how" (Zoom, Phone, In person...), "link" (to join) and "people" ({name, email}).
const MEETING_KINDS = [["zoom.us", "Zoom"], ["meet.google.com", "Google Meet"], ["teams.microsoft.com", "Teams"], ["webex.com", "Webex"]];

// The fields as far as the details Google gave can fill them.
function meetingFields(details) {
  const d = details || {};
  const link = (d.links || []).find(l => !junkLink(l)) || "";
  let how = "";
  try {
    const host = new URL(link).hostname;
    how = (MEETING_KINDS.find(([h]) => host === h || host.endsWith(`.${h}`)) || [])[1] || "";
  } catch { /* no link */ }
  return { where: d.location || "", how, link, people: (d.guests || []).map(g => ({ name: cleanName(g.name, g.email), email: g.email })) };
}

// How much a set of details says: its links, guests and place.
const richness = d => (d?.links?.length || 0) + (d?.guests?.length || 0) + (d?.location ? 1 : 0);

// A Google Meet link that is one of Google's own pages, not a meeting ("/abc-defg-hij" is one).
const junkLink = link => /^https:\/\/meet\.google\.com\//.test(link || "") && !/^https:\/\/meet\.google\.com\/[a-z]{3}-[a-z]{4}-[a-z]{3}(?:[?#]|$)/.test(link);

// A guest's name without the "*" and "Organiser" Google writes after it, and with no name if it is just the address.
const cleanName = (name, email) => {
  const n = String(name || "").replace(/\s*\*\s*(?:organi[sz]er|optional)?\s*$/i, "").replace(/\s*organi[sz]er\s*$/i, "").trim();
  return n.toLowerCase().startsWith(String(email).toLowerCase()) ? "" : n;
};

// The task with its empty fields filled from the details, and a stray link and names tidied;
// the same task if nothing changes.
function fillMeeting(task, details) {
  const empty = v => !v || (Array.isArray(v) && !v.length);
  let base = task;
  if (junkLink(base.link)) base = { ...base, link: "", how: base.how === "Google Meet" ? "" : base.how };
  if (base.people?.some(g => cleanName(g.name, g.email) !== g.name)) {
    base = { ...base, people: base.people.map(g => ({ ...g, name: cleanName(g.name, g.email) })) };
  }
  const add = Object.fromEntries(Object.entries(meetingFields(details)).filter(([k, v]) => empty(base[k]) && !empty(v)));
  return Object.keys(add).length ? { ...base, ...add } : base;
}

// Birthdays, anniversaries and festivals are kept apart from the events to be done. An
// event's "kind" is one of these, or "" for an ordinary event; if it has none set,
// it is worked out from the name and, for ones copied from Google, from its note.
// Words that make an event a death anniversary: "Uncle Sam passed away", "Aunt's punyatithi".
const DEATH = /\b(passed away|passed on|passing|died|death|demise|remembrance|in memory|in memoriam|punyatithi|barsi|shraddh|shradh|memorial)\b/i;
const OCCASIONS = { birthday: "Birthdays", anniversary: "Anniversaries", festival: "Festivals" };
// What a timed event is: a "task" (the default), an "event" (held somewhere, with travel to it) or a
// "meeting" (with people, and perhaps a video link). One that was never given a type is a meeting if it has
// people or a link, an event if it has a place, else a task. Switching type keeps every field.
const EVENT_TYPES = { task: "Task", event: "Event", meeting: "Meeting" };
function eventTypeOf(task) {
  if (EVENT_TYPES[task.type]) return task.type;
  if ((task.people || []).length || task.link) return "meeting";
  return task.where || task.travel ? "event" : "task";
}
const FESTIVALS = /\b(navami|naraka|chaturd(?:ash|as)i|chaturthi|saptami|ashtami|panchami|s(?:has|as)h?thi|d(?:ash|as)ami|ekad(?:ash|as)i|dwad(?:ash|as)i|trayod(?:ash|as)i|(?:purnima|pournami|poornima)|(?:amavasya|amavasai)|bhai\s+(?:dooj|duj|dhooj)|milad[\s-]*(?:un|e)?[\s-]*nabi|eid[\s-]*e[\s-]*milad|mawlid|martyr(?:dom|s|'s)?\s+day|shaheedi\s+(?:diwas|purab)|diwali|deepavali|dhanteras|bhai dooj|govardhan puja|christmas|eid|id-ul-fitr|id-ul-zuha|bakrid|bakri id|ramadan|muharram|holi|holika|easter|good friday|dussehra|dasara|vijayadashami|navratri|durga puja|durga ashtami|ganesh chaturthi|ganesh utsav|raksha bandhan|rakhi|janmashtami|onam|thiruvonam|vishu|pongal|makar sankranti|sankranti|lohri|baisakhi|vaisakhi|bihu|ugadi|gudi padwa|maha shivaratri|shivaratri|ram navami|hanuman jayanti|vasant panchami|basant panchami|karva chauth|chh?ath(?:\s+(?:puja|pooja))?|chhat\s+(?:puja|pooja)|(?:lakshmi|laxmi|kali|saraswati|vishwakarma|vishvakarma|annapurna|jagaddhatri)\s+(?:puja|pooja)|rath yatra|buddha purnima|mahavir jayanti|guru nanak jayanti|gurpurab|guru purnima|parsi new year|navroz|thanksgiving|halloween|new year'?s?( day| eve)?|republic day|independence day|gandhi jayanti)\b/i;
function kindOf(task) {
  if (task.kind !== undefined) return OCCASIONS[task.kind] ? task.kind : "";
  const title = String(task.title || "");
  if (/\b(birthdays?|bdays?)\b/i.test(title)) return "birthday";
  if (/\banniversar(y|ies)\b/i.test(title) || DEATH.test(title)) return "anniversary";
  // Google notes its holidays "Public holiday" or "Observance", sometimes with the next line run on.
  if (/^(public holiday|observance|holiday\b)/i.test(task.details?.description || "")) return "festival";
  // An all-day "Shivaji Jayanti" or "Ambedkar Jayanthi" is a festival.
  const allDay = task.places?.length > 0 && task.places.every(p => !p.time);
  if (allDay && /\bjayant(?:i|hi|y)\b/i.test(title)) return "festival";
  return task.gcal && FESTIVALS.test(title) ? "festival" : "";
}

// The birthdays and anniversaries of people one knows, kept for good in their own list
// ("occasions"), apart from the events on the calendar, which come and go. Each is
// { id, kind, name, month, day, year (the first year, if known, or null), note, source, added }
// and happens every year on its day.
const OCCASION_KINDS = ["birthday", "anniversary"];

// The name in an event's title: "Sam's birthday" and "Sam - Birthday" are both "Sam".
function occasionName(title) {
  const name = String(title).replace(/\s+/g, " ")
    .replace(/[’']s\s+(?:\d+(?:st|nd|rd|th)\s+)?(?:birthday|bday|b-day|anniversary)\b.*$/i, "")
    .replace(/[’']s\s+(?:death\s+anniversary|punyatithi|barsi|shraddh|shradh|remembrance|memorial)\b.*$/i, "")
    .replace(/[\s,:–-]*\b(?:birthdays?|bdays?|death|passed (?:away|on)|passing|died|demise|remembrance|in memory|in memoriam|punyatithi|barsi|shraddh|shradh|memorial|anniversar(?:y|ies))\b.*$/i, "").trim();
  return name || String(title).trim();
}

// What a birthday or anniversary on a day says: { id, kind, name, month, day }, or null if the
// title is neither (and no kind was chosen for it). The id is the same whichever year it is found in.
function occasionOf(title, date, chosen) {
  // "chosen" is the kind set by hand on an event, which counts even if its name does not say so.
  const kind = chosen || kindOf({ title, gcal: "x" });
  if (!OCCASION_KINDS.includes(kind) || !/^\d{4}-\d{2}-\d{2}$/.test(date || "")) return null;
  const name = occasionName(title);
  const [, month, day] = date.split("-").map(Number);
  // A death anniversary is an anniversary of its own sort, remembered apart from a wedding's.
  const what = kind === "anniversary" && DEATH.test(title) ? "death" : "";
  return { id: `${what || kind}|${name.toLowerCase()}|${date.slice(5)}`, kind, ...(what && { what }), name, month, day };
}

// The list with any new birthdays and anniversaries from "found" ({ title, date } each)
// added; the same list if there are none. "ignored" are the ones deleted, never added again.
function rememberOccasions(records, found, ignored = [], now = Date.now()) {
  const have = new Set(records.map(r => r.id));
  const skip = new Set(ignored);
  const added = [];
  for (const { title, date, kind } of found) {
    const o = occasionOf(title, date, kind);
    if (!o || have.has(o.id) || skip.has(o.id)) continue;
    have.add(o.id);
    added.push({ ...o, year: null, note: "", source: "google", added: now });
  }
  return added.length ? [...records, ...added] : records;
}

// The next day, today or later, that the occasion falls on. 29 February is the 28th in other years.
function nextOccasionDay(record, today) {
  const year = Number(today.slice(0, 4));
  for (const y of [year, year + 1]) {
    const key = `${y}-${pad(record.month)}-${pad(Math.min(record.day, daysInMonth(y, record.month - 1)))}`;
    if (key >= today) return key;
  }
}

// Brings the saved list up to date from the events Google Calendar has shown and the tasks
// on the calendar, and gives it. Saved only if something was added.
// A copied event that is a plain name on the day of a saved birthday or anniversary of that name is
// another year of it, such as a repeat that Google still lists under the name it had before it was
// renamed. It is given the same kind. Others are left as they are.
function classifyByOccasions(tasks, records) {
  let changed = false;
  const next = tasks.map(t => {
    if (t.origin !== "google" || t.kind !== undefined || kindOf(t)) return t;
    const name = cleanTitle(t.title).toLowerCase();
    const record = records.find(r => r.name.toLowerCase() === name && t.places.some(p => Number(p.date.slice(5, 7)) === r.month && Number(p.date.slice(8, 10)) === r.day));
    if (!record) return t;
    changed = true;
    return { ...t, kind: record.kind };
  });
  return changed ? next : tasks;
}
function updateOccasions(store, tasks) {
  const found = [...Object.values(store.get("gcal") || {}).map(e => ({ title: cleanTitle(e.title || ""), date: e.date })),
    ...tasks.flatMap(t => t.places.map(p => ({ title: t.title, date: p.date, kind: t.kind || undefined })))];
  const before = store.get("occasions") || [];
  const after = rememberOccasions(before, found, store.get("prefs")?.occasionsIgnored || []);
  if (after !== before) store.set("occasions", after);
  return after;
}

// The tasks on the calendar that are this occasion, to go with it if it is deleted.
const tasksOfOccasion = (tasks, id) => tasks.filter(t => t.places.some(p => occasionOf(t.title, p.date, t.kind || undefined)?.id === id));

// Google's name for a draft or empty event, or one that was read wrongly.
const untitled = title => /^\(?no title\)?$/i.test(String(title).trim()) ||
  // Just a time, such as "10:30am", is what a chip with no name reads as.
  /^\d{1,2}(?::\d{2})?\s*[ap]m$/i.test(String(title).trim()) ||
  // A name that is really the page's parts run together, with a time range in it: "2:30pmCall2:30pm to 3:45pm".
  /\d\s*[ap]m\s+to\s+(?:\d{1,2}\s+\w+\s+\d{4}\s+at\s+)?\d{1,2}(?::\d{2})?\s*[ap]m\s*$/i.test(String(title).trim());

// An event's name without "All day", which Google puts beside the name of one that
// lasts the day, and without the spaces and commas left around it.
function cleanTitle(title) {
  return String(title).replace(/\s+/g, " ")
    // A Google task is read as its name and then "task: " and its name again.
    .replace(/^(.+?)\s*task:\s*\1$/i, "$1")
    .replace(/^all[\s-]?day[\s,:–-]+/i, "").replace(/[\s,(–-]*\ball[\s-]?day\)?[\s,.]*$/i, "").replace(/(?<=[a-z'’.)])All day$/, "").trim();
}

// Where a block ends up when one of its edges is dragged to "minutes". It snaps
// to quarter hours, lasts at least one, and stays within the day.
function resize(start, length, edge, minutes) {
  const at = Math.round(minutes / 15) * 15;
  const end = start + length;
  if (edge === "top") {
    const from = Math.max(0, Math.min(at, end - 15));
    return { start: from, length: end - from };
  }
  return { start, length: Math.max(15, Math.min(at, 1440) - start) };
}

// One-time tasks whose every place has gone by without being ticked off.
// The first free stretch of "length" minutes on "days", in turn, that starts within two hours of "time" (the nearest start on
// a day first, by quarter hours): { date, time }, or null. "dayOf" gives a day's { from, to, busy: [[start, end]] }, in
// minutes: nothing starts before "from" or ends after "to".
const NEAR_MINUTES = 120;
function freeNear(days, time, length, dayOf) {
  const wanted = minutesOf(time);
  for (const date of days) {
    const { from, to, busy } = dayOf(date);
    for (let off = 0; off <= NEAR_MINUTES; off += 15) {
      for (const start of off ? [wanted - off, wanted + off] : [wanted]) {
        if (start >= from && start + length <= to && !busy.some(([s, e]) => start < e && start + length > s)) return { date, time: timeOf(start) };
      }
    }
  }
  return null;
}

const isMissed = (task, today) => task.repeat === "once" && !task.done && task.places.length > 0 &&
  task.places.every(p => p.date < today);

// Whether the time to finish by has passed. With no time, the whole day counts.
const isOverdue = (task, today, minutes) => task.repeat === "once" && !task.done && Boolean(task.due) &&
  (task.due < today || (task.due === today && Boolean(task.dueTime) && minutesOf(task.dueTime) < minutes));

// The start of the window of "size" minutes to show for a time of day. Three
// hours begin at the current hour; longer windows split the day evenly.
const windowFor = (size, minutes) => size === 180
  ? Math.min(Math.floor(minutes / 60) * 60, 1440 - size)
  : Math.floor(minutes / size) * size;

// The window before or after, as { start, days } where "days" is -1, 0 or 1.
function stepWindow(size, start, direction) {
  if (direction > 0) return start >= 1440 - size ? { start: 0, days: 1 } : { start: Math.min(start + size, 1440 - size), days: 0 };
  return start <= 0 ? { start: 1440 - size, days: -1 } : { start: Math.max(start - size, 0), days: 0 };
}

// What to look at now: whatever is under way, else the next timed thing today.
function nowAndNext(tasks, today, minutes) {
  const timed = dayPlan(tasks, today).filter(o => o.time && !o.done);
  return {
    now: timed.find(o => minutesOf(o.time) <= minutes && minutes < minutesOf(o.time) + o.length),
    next: timed.find(o => minutesOf(o.time) > minutes),
  };
}

if (typeof module !== "undefined") {
  module.exports = { upcomingWarnings, keyOf, weekdayOf, minutesOf, timeOf, addDays, addMonths, occurrences, dayPlan, nextOccurrence, showAfter, firstDay, addPlace, movePlace, moveOne, withDone, goalChoices, goalUnder, upgrade, importEvents, cleanTitle, meetingFields, fillMeeting, byProximity, inSync, seriesOf, fitRepeat, kindOf, eventTypeOf, EVENT_TYPES, OCCASIONS, occasionName, occasionOf, rememberOccasions, updateOccasions, classifyByOccasions, nextOccasionDay, tasksOfOccasion,
    resize, freeNear, windowFor, stepWindow, isMissed, isOverdue, nowAndNext };
}
