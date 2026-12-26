// Timesheets: the time actually spent on the goals that keep one (goal.timesheet). Nothing here comes from the plan, from tasks
// or from the "actuals" calendar: an entry is there because it was put there. Kept in the "timesheet" document:
//   { entries: [{ id, goal, name, date: "2027-01-04", start, end, note }] }
// with start and end in minutes from midnight, in quarter hours. No two entries share any time, and none is ahead of now.
// "name" is the goal's, so that entries can still be read once it is gone. No page access, so test_timesheet.js runs it
// under Node.

const TIMESHEET_KEY = "timesheet";
const TIMESHEET_STEP = 15; // minutes

// Whether time up to minute "end" of a day has all gone by. "now" is { date, minute }.
const gone = (date, end, now) => date < now.date || (date === now.date && end <= Math.floor(now.minute / TIMESHEET_STEP) * TIMESHEET_STEP);

const inTimeOrder = entries => [...entries].sort((a, b) => a.date.localeCompare(b.date) || a.start - b.start);

// Two stretches of a goal that touch become one, unless each has a note of its own.
function joinEntries(entries) {
  const out = [];
  for (const entry of inTimeOrder(entries)) {
    const last = out[out.length - 1];
    if (last && last.goal === entry.goal && last.date === entry.date && last.end === entry.start && (!last.note || !entry.note || last.note === entry.note)) {
      out[out.length - 1] = { ...last, end: entry.end, note: last.note || entry.note };
    } else out.push(entry);
  }
  return out;
}

// Painting: the goal gets what is free, and gone by, between "start" and "end". Time already entered is left as it is, so that
// nothing entered is painted over by mistake. The same list if there is nothing to add.
function paintEntries(entries, { goal, name, date, start, end }, now, newId) {
  const last = date === now.date ? Math.floor(now.minute / TIMESHEET_STEP) * TIMESHEET_STEP : date < now.date ? 1440 : 0;
  const added = [];
  let from = start;
  const to = Math.min(end, last);
  for (const taken of inTimeOrder(entries.filter(e => e.date === date && e.end > start && e.start < to))) {
    if (taken.start > from) added.push([from, taken.start]);
    from = Math.max(from, taken.end);
  }
  if (from < to) added.push([from, to]);
  if (!added.length) return entries;
  return joinEntries([...entries, ...added.map(([a, b]) => ({ id: newId(), goal, name, date, start: a, end: b, note: "" }))]);
}

// Erasing: entries lose what they have between "start" and "end"; one cut in two keeps its note on both. The same list if
// there is nothing there.
function eraseEntries(entries, { date, start, end }, newId) {
  if (!entries.some(e => e.date === date && e.end > start && e.start < end)) return entries;
  return entries.flatMap(e => {
    if (e.date !== date || e.end <= start || e.start >= end) return [e];
    const left = e.start < start ? { ...e, end: start } : null;
    const right = e.end > end ? { ...e, start: end, id: left ? newId() : e.id } : null;
    return [left, right].filter(Boolean);
  });
}

// An entry as typed, added or put in place of the one with its id: { entries } or { problem }.
function saveEntry(entries, entry, now) {
  const { date, start, end } = entry;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || "")) return { problem: "Pick the day." };
  if (!Number.isInteger(start) || !Number.isInteger(end)) return { problem: "Pick the start and end times." };
  if (end <= start) return { problem: "The end must be after the start." };
  if (!gone(date, end, now)) return { problem: "Only time that has gone by can be entered." };
  const clash = entries.find(e => e.id !== entry.id && e.date === date && e.end > start && e.start < end);
  if (clash) return { problem: `That overlaps an entry for ${clash.name}.` };
  return { entries: inTimeOrder([...entries.filter(e => e.id !== entry.id), entry]) };
}

// A goal's entries from one day to another, both included, in time order.
const entriesBetween = (entries, goal, first, last) => inTimeOrder(entries.filter(e => e.goal === goal && e.date >= first && e.date <= last));

const entryHours = entries => entries.reduce((sum, e) => sum + (e.end - e.start), 0) / 60;

const clockText = minutes => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

// The entries as a spreadsheet, with their total. A note that a spreadsheet would take for a formula is kept as words.
function timesheetCsv(entries) {
  const cell = text => {
    const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
    return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
  };
  const rows = [["Date", "Start", "End", "Hours", "Note"],
    ...entries.map(e => [e.date, clockText(e.start), clockText(e.end), entryHours([e]).toFixed(2), e.note || ""]),
    ["Total", "", "", entryHours(entries).toFixed(2), ""]];
  return rows.map(row => row.map(cell).join(",")).join("\r\n") + "\r\n";
}

if (typeof module !== "undefined") module.exports = { TIMESHEET_STEP, joinEntries, paintEntries, eraseEntries, saveEntry, entriesBetween, entryHours, clockText, timesheetCsv };
