// The Plan page's Timesheet mode and Timesheet tab (rules in timesheet-core.js). In the mode, sweeping over the hours enters
// time spent on a goal that keeps a timesheet, in quarter hours; the plan and the tasks show faded behind, only as a reminder.
// Loaded before plan.js, whose helpers it uses once that has run.

let timing = false; // Whether the mode is on.
let tsGoal = null; // The goal painted with.
let tsErasing = false;
let tsSelecting = false; // Whether a tap selects an entry, to move it to another goal; nothing is painted.
let tsSelected = null; // The id of the entry selected.
let tsDraft = null; // The entries as a stroke leaves them, before they are saved.
let tsUndone = []; // What can be taken back, newest last: [{ removed, added }], since the mode was switched to.
let tsNotice = ""; // Why the last stroke entered nothing.
let tsOpen = false; // Whether the mode can be used (timesheetUsable); settled each time the modes are drawn.

const tsEntries = () => tsDraft || store.get(TIMESHEET_KEY)?.entries || [];
const tsNow = () => ({ date: todayKey(), minute: minutesNow() });
const tsGoals = () => inGoalOrder(allGoals().filter(g => g.timesheet));
const tsName = entry => allGoals().find(g => g.id === entry.goal)?.name || entry.name || "A goal that is gone";
const tsColour = id => allGoals().find(g => g.id === id)?.colour || "#888";

function tsSave(entries) {
  store.set(TIMESHEET_KEY, { entries });
}

// Saves a change so that Undo can take it back.
function tsCommit(next) {
  const before = store.get(TIMESHEET_KEY)?.entries || [];
  const texts = list => new Set(list.map(e => JSON.stringify(e)));
  const had = texts(before), has = texts(next);
  const change = { removed: before.filter(e => !has.has(JSON.stringify(e))), added: next.filter(e => !had.has(JSON.stringify(e))) };
  if (!change.removed.length && !change.added.length) return;
  tsUndone.push(change);
  tsSave(next);
}

function tsUndo() {
  const change = tsUndone.pop();
  if (!change) return;
  const drop = new Set([...change.added, ...change.removed].map(e => e.id));
  tsSave([...tsEntries().filter(e => !drop.has(e.id)), ...change.removed]);
  render();
}

// Whether an active goal keeps a timesheet or, failing that, what is on show (from the month, what the mode would open)
// has hours of a goal that keeps one, or an entry.
function timesheetUsable() {
  if (tsGoals().some(isActive)) return true;
  const shown = view === "month" ? defaultView() : view;
  const keys = shown === "week" ? [0, 1, 2, 3, 4, 5, 6].map(i => addDays(weekStart(cursor), i)) : [cursor];
  const first = SPANS[shown] && view !== "month" ? from : 0, last = SPANS[shown] && view !== "month" ? from + SPANS[shown] : 1440;
  const ids = new Set(tsGoals().map(g => g.id));
  return keys.some(key => tsEntries().some(e => e.date === key && e.start < last && e.end > first)
    || (ids.size > 0 && goalAreas(key, first, last, true).some(({ o }) => ids.has(o.goal.id))));
}

const tsSelection = () => tsSelecting ? tsEntries().find(e => e.id === tsSelected) : undefined;

// Gives the selected entry to another goal.
function tsMove(entry, goal) {
  const { entries, problem } = saveEntry(tsEntries(), { ...entry, goal: goal.id, name: goal.name }, tsNow());
  tsNotice = problem || "";
  if (entries) tsCommit(entries);
  render();
}

// The brush, eraser, Select and Undo, and the goals to paint with, under the modes.
function timesheetTools() {
  const goals = tsGoals();
  if (!goals.some(g => g.id === tsGoal)) tsGoal = goals[0]?.id ?? null;
  if (!goals.length) {
    return [element("p", { className: "muted ts-how", textContent: "No goal keeps a timesheet yet. Open a goal's page and switch on “Keep a timesheet”." })];
  }
  const brushTool = button("Paint timesheet", () => { tsErasing = tsSelecting = false; tsNotice = ""; render(); }, { className: "paint-glow paints", disabled: !tsOpen, title: "Enter the time you spent, a quarter hour at a time" });
  brushTool.setAttribute("aria-pressed", !tsErasing && !tsSelecting);
  const eraser = button("Eraser", () => { tsErasing = true; tsSelecting = false; tsNotice = ""; render(); }, { className: "tool erases", disabled: !tsOpen, title: "Take time off the timesheet" });
  eraser.setAttribute("aria-pressed", tsErasing);
  const select = button("Select", () => { tsSelecting = true; tsErasing = false; tsSelected = null; tsNotice = ""; render(); },
    { className: "tool", disabled: !tsOpen, title: "Select an entry, to move it to another goal" });
  select.setAttribute("aria-pressed", tsSelecting);
  const selected = tsSelection();
  const undo = button("Undo", tsUndo, { className: "tool undoes", title: "Take back the last change", disabled: !tsUndone.length });
  const swatches = goals.map(g => {
    // With an entry selected, a goal takes it; otherwise it is taken up as the brush.
    const b = button(g.name, () => {
      if (selected) return tsMove(selected, g);
      tsGoal = g.id; tsErasing = tsSelecting = false; render();
    }, { className: "swatch", title: selected ? `Move the selected entry to ${g.name}` : `Enter time for ${g.name}` });
    b.style.setProperty("--c", g.colour);
    b.setAttribute("aria-pressed", selected ? g.id === selected.goal : !tsErasing && !tsSelecting && g.id === tsGoal);
    return b;
  });
  const how = !tsOpen ? "No active goal keeps a timesheet, and this view has no timesheet hours or entries. Turn to one that does, or use “Add entry” in the Timesheet tab below."
    : tsNotice || (selected ? `Selected: ${tsName(selected)}, ${format(selected.date, { weekday: "short", day: "numeric", month: "short" })}, ${clockText(selected.start)}–${clockText(selected.end)}. Tap another goal to move it there.`
    : tsSelecting ? "Tap an entry to select it, then tap a goal to move it there."
    : tsErasing ? "Sweep over the calendar to take time off the timesheet."
    : "Sweep over the time you actually spent. Tap a bracket to see its note, or change it.");
  return [element("div", { className: "break" }), brushTool, eraser, select, undo, element("div", { className: "break" }), ...swatches,
    element("p", { className: "muted ts-how", role: "status", textContent: how })];
}

// A day's entries, each a square bracket down the right of the day with its goal's name and its times, so that what is under it can be seen.
function timesheetBlocks(key, from, to) {
  return tsEntries().filter(e => e.date === key && e.start < to && e.end > from).map(entry => {
    const top = Math.max(entry.start, from), bottom = Math.min(entry.end, to);
    const name = tsName(entry), start = clockText(entry.start), end = clockText(entry.end);
    const height = (bottom - top) / 60 * HOUR - 1;
    // A tall one has the name running down it, between the times; a shorter one has it above them, and the shortest, beside.
    const tall = height >= 56;
    const node = button("", event => {
      event.stopPropagation();
      if (tsSelecting) { tsSelected = entry.id; tsNotice = ""; render(); }
      else if (!tsErasing) viewEntry(entry);
    }, { className: `ts-entry${tall ? " tall" : height < 22 ? " flat" : ""}`, title: `${name}, ${start}–${end}`, ariaLabel: `${name}, ${start} to ${end}` });
    if (tsSelecting) node.setAttribute("aria-pressed", entry.id === tsSelected);
    const text = (textContent, className = "") => element("span", { textContent, className });
    const named = text(name, "ts-name");
    node.append(...(tall ? [text(start), named, text(end)] : [named, text(`${start}–${end}`)]));
    node.style.cssText = `top:${(top - from) / 60 * HOUR}px;height:${height}px`;
    node.style.setProperty("--c", tsColour(entry.goal));
    // A sweep that starts on an entry is for the eraser; otherwise it is a tap, to see it or select it.
    node.onpointerdown = event => { if (!tsErasing) event.stopPropagation(); };
    return node;
  });
}

// What was done in an entry's time, with a way on to changing it.
function viewEntry(entry) {
  $("ts-view-goal").textContent = tsName(entry);
  $("ts-view-when").textContent = `${format(entry.date, { weekday: "short", day: "numeric", month: "short" })}, ${clockText(entry.start)}–${clockText(entry.end)} (${entryHours([entry]).toFixed(2)} hours)`;
  $("ts-view-note").textContent = entry.note || "No note yet.";
  $("ts-view-note").classList.toggle("muted", !entry.note);
  $("ts-view-edit").onclick = () => { $("ts-view").close(); openEntry(entry); };
  $("ts-view").showModal();
}

// A stroke: the quarter hours swept over are entered or taken off, shown as it goes and saved when the pointer is let go.
function startTimesheetStroke(event) {
  if (event.button !== 0 || !tsOpen || tsSelecting || (!tsErasing && !tsGoal) || warnedOfPaint(event)) return;
  event.preventDefault();
  const goal = allGoals().find(g => g.id === tsGoal);
  const base = tsEntries();
  let draft = base, last = null, ahead = false;
  resizing = true; // so that the minute's redraw leaves the stroke alone
  const stroke = e => {
    const column = document.elementFromPoint(e.clientX, e.clientY)?.closest(".col.times");
    if (!column?.dataset.key) return;
    const date = column.dataset.key, at = Number(column.dataset.from) + (e.clientY - column.getBoundingClientRect().top) / HOUR * 60;
    const cell = Math.max(0, Math.min(1440 - TIMESHEET_STEP, Math.floor(at / TIMESHEET_STEP) * TIMESHEET_STEP));
    if (last?.date === date && last.cell === cell) return;
    // All that lies between this and the last one, which a quick sweep would skip.
    const from = last?.date === date ? Math.min(last.cell, cell) : cell, end = (last?.date === date ? Math.max(last.cell, cell) : cell) + TIMESHEET_STEP;
    last = { date, cell };
    ahead ||= !tsErasing && !gone(date, end, tsNow());
    draft = tsErasing ? eraseEntries(draft, { date, start: from, end }, newId)
      : paintEntries(draft, { goal: goal.id, name: goal.name, date, start: from, end }, tsNow(), newId);
    tsDraft = draft;
    renderCalendar();
  };
  stroke(event);
  follow(stroke, ok => {
    tsDraft = null;
    resizing = false;
    tsNotice = ok && ahead ? "Only time that has gone by can be entered." : "";
    if (ok && draft !== base) tsCommit(draft);
    render();
  });
}

// ---- One entry ----

let tsEditing = null; // { id, name } of the entry open, with no id for a new one.

// Opens an entry, or a new one filled in from "entry", to be saved only when Save is pressed.
function openEntry(entry = {}) {
  const goals = tsGoals(), goalId = entry.goal ?? tsGoal ?? goals[0]?.id;
  const options = goals.map(g => new Option(g.name, g.id, false, g.id === goalId));
  if (entry.id && !goals.some(g => g.id === entry.goal)) options.push(new Option(tsName(entry), entry.goal, false, true));
  tsEditing = { id: entry.id, name: entry.name };
  $("ts-goal").replaceChildren(...options);
  $("ts-date").value = entry.date ?? todayKey();
  $("ts-date").max = todayKey();
  const times = (first, last) => [new Option("—", ""), ...Array.from({ length: (last - first) / TIMESHEET_STEP + 1 },
    (_, i) => new Option(clockText(first + i * TIMESHEET_STEP), first + i * TIMESHEET_STEP))];
  $("ts-start").replaceChildren(...times(0, 1440 - TIMESHEET_STEP));
  $("ts-end").replaceChildren(...times(TIMESHEET_STEP, 1440));
  $("ts-start").value = entry.start ?? "";
  $("ts-end").value = entry.end ?? "";
  $("ts-note").value = entry.note ?? "";
  $("ts-delete").hidden = !entry.id;
  $("ts-warning").hidden = true;
  $("ts-editor").showModal();
}

function setUpEntryForm() {
  $("ts-cancel").onclick = () => $("ts-editor").close();
  $("ts-delete").onclick = () => {
    tsCommit(tsEntries().filter(e => e.id !== tsEditing.id));
    $("ts-editor").close();
    render();
  };
  $("ts-edit").onsubmit = event => {
    event.preventDefault();
    const goal = $("ts-goal").value;
    const time = id => $(id).value === "" ? null : Number($(id).value);
    const { entries, problem } = saveEntry(tsEntries(), { id: tsEditing.id || newId(), goal, name: allGoals().find(g => g.id === goal)?.name || tsEditing.name,
      date: $("ts-date").value, start: time("ts-start"), end: time("ts-end"), note: $("ts-note").value.trim() }, tsNow());
    $("ts-warning").textContent = problem || "";
    $("ts-warning").hidden = !problem;
    if (problem) return;
    tsCommit(entries);
    $("ts-editor").close();
    render();
  };
}

// ---- The tab ----

let tsShown = null; // The goal whose timesheet is in the tab.
let tsPeriod = "week"; // or "month"
let tsAt = null; // A day of the week or month shown.

function renderTimesheetTab() {
  const panel = $("tab-timesheet");
  const entries = tsEntries();
  // Goals that keep one, and any with entries from when they did.
  const goals = new Map(tsGoals().map(g => [g.id, g.name]));
  for (const e of entries) if (!goals.has(e.goal)) goals.set(e.goal, tsName(e));
  if (!goals.size) {
    return panel.replaceChildren(element("p", { className: "muted", textContent: "No goal keeps a timesheet yet. Open a goal's page and switch on “Keep a timesheet”." }));
  }
  if (!goals.has(tsShown)) tsShown = goals.keys().next().value;
  tsAt ??= todayKey();
  const first = tsPeriod === "week" ? weekStart(tsAt) : `${tsAt.slice(0, 8)}01`;
  const last = addDays(tsPeriod === "week" ? addDays(first, 7) : addMonths(first, 1), -1);
  const rows = entriesBetween(entries, tsShown, first, last);
  const turn = by => { tsAt = tsPeriod === "week" ? addDays(first, 7 * by) : addMonths(first, by); renderTimesheetTab(); };
  const goalPick = element("select", { ariaLabel: "Goal" }, ...[...goals].map(([id, name]) => new Option(name, id, false, id === tsShown)));
  goalPick.onchange = () => { tsShown = goalPick.value; renderTimesheetTab(); };
  const periodPick = element("select", { ariaLabel: "Period" }, ...[["week", "Week"], ["month", "Month"]].map(([v, text]) => new Option(text, v, false, v === tsPeriod)));
  periodPick.onchange = () => { tsPeriod = periodPick.value; renderTimesheetTab(); };
  const title = tsPeriod === "month" ? format(first, { month: "long", year: "numeric" })
    : `${format(first, { day: "numeric", month: "short" })} to ${format(last, { day: "numeric", month: "short", year: "numeric" })}`;
  const download = button("Download CSV", () => {
    const link = element("a", { href: URL.createObjectURL(new Blob(["\ufeff", timesheetCsv(rows)], { type: "text/csv" })),
      download: `Timesheet ${goals.get(tsShown).replace(/[\\/:*?"<>|]+/g, " ")} ${first} to ${last}.csv` });
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }, { disabled: !rows.length });
  const row = (cells, tag = "td") => element("tr", {}, ...cells.map(c => element(tag, {}, c)));
  const table = element("table", { className: "ts-table" },
    element("thead", {}, row(["Date", "Start", "End", "Hours", "Note", ""], "th")),
    element("tbody", {}, ...rows.map(e => row([format(e.date, { weekday: "short", day: "numeric", month: "short" }), clockText(e.start), clockText(e.end),
      entryHours([e]).toFixed(2), e.note, button("Edit", () => openEntry(e), { ariaLabel: `Edit the entry of ${e.date} at ${clockText(e.start)}` })]))),
    element("tfoot", {}, row(["Total", "", "", entryHours(rows).toFixed(2), "", ""])));
  panel.replaceChildren(
    element("div", { className: "actions ts-controls" }, goalPick, periodPick,
      button("‹", () => turn(-1), { ariaLabel: `Previous ${tsPeriod}` }), button("›", () => turn(1), { ariaLabel: `Next ${tsPeriod}` })),
    element("h3", { textContent: `${goals.get(tsShown)}: ${title}` }),
    rows.length ? element("div", { className: "ts-scroll" }, table) : element("p", { className: "muted", textContent: "Nothing entered." }),
    element("div", { className: "actions" },
      ...(tsGoals().some(g => g.id === tsShown) ? [button("Add entry", () => openEntry({ goal: tsShown }), { className: "primary" })] : []), download));
}
