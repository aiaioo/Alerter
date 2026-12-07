// The Plan page: a to-do list beside a calendar. Everything is kept in this
// browser's localStorage. Dates and repeats are worked out in plan-core.js.

const $ = id => document.getElementById(id);
const STORE = "minclutter-plan";
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const VIEWS = { half: "Half day", day: "Day", week: "Week", month: "Month" };
const SLOT = 28; // Height in pixels of half an hour.

function element(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}
const button = (textContent, onclick, props = {}) => element("button", { type: "button", textContent, onclick, ...props });
const format = (key, options) => dateOf(key).toLocaleDateString(undefined, options);
const todayKey = () => keyOf(new Date());
const minutesNow = () => new Date().getHours() * 60 + new Date().getMinutes();

let tasks = load();
let view = localStorage.getItem(STORE + "-view") || "day";
if (!VIEWS[view]) view = "day";
let cursor = todayKey();
let half = minutesNow() < 720 ? 0 : 1;
let picked = null; // { id, orig, onlyThis } while something waits to be placed.
let previous = null;
let scrollKey = "";

function load() {
  try { return JSON.parse(localStorage.getItem(STORE)) || []; } catch { return []; }
}

// Every change goes through here, so that every change can be undone.
function commit(next, message) {
  previous = tasks;
  tasks = next;
  localStorage.setItem(STORE, JSON.stringify(tasks));
  $("message").textContent = message;
  $("status").hidden = false;
  clearTimeout(commit.timer);
  commit.timer = setTimeout(() => $("status").hidden = true, 8000);
  render();
}
const find = id => tasks.find(t => t.id === id);
const replace = (task, message) => commit(tasks.map(t => t.id === task.id ? task : t), message);

function toggleDone(task, orig) {
  const done = { ...task.done };
  if (done[orig]) delete done[orig];
  else done[orig] = true;
  replace({ ...task, done }, done[orig] ? `Nice work: ${task.title} ✓` : `${task.title} is not done yet`);
}

function pickUp(id, orig = null, onlyThis = false) {
  picked = picked && picked.id === id && picked.orig === orig ? null : { id, orig, onlyThis };
  render();
}

// Puts the picked or dragged thing on a day. A time of undefined (month view)
// keeps whatever time it already had.
function place(date, time) {
  const task = picked && find(picked.id);
  if (!task) return;
  const { orig, onlyThis } = picked;
  const old = orig && occurrenceTime(task, orig);
  const at = time === undefined ? old ?? task.time ?? null : time;
  picked = null;
  const when = `${format(date, { weekday: "short", day: "numeric", month: "short" })}${at ? ` at ${at}` : ""}`;
  if (orig && onlyThis) replace(moveOne(task, orig, date, at), `Moved this one to ${when}`);
  else replace(schedule(task, date, at, orig), `${task.title}: ${when}`);
}
const occurrenceTime = (task, orig) => task.moved?.[orig] ? task.moved[orig].time : task.time;

// Makes a node draggable and clickable as "this thing".
function draggable(node, id, orig, onlyThis) {
  node.draggable = true;
  node.ondragstart = event => {
    picked = { id, orig, onlyThis };
    event.dataTransfer.setData("text/plain", find(id).title);
    // Redrawing here would remove the node mid-drag and cancel the drag.
  };
  node.ondragend = () => { if (picked) { picked = null; render(); } };
  return node;
}

function dropTarget(node, date, time) {
  node.ondragover = event => { if (picked) { event.preventDefault(); node.classList.add("over"); } };
  node.ondragleave = () => node.classList.remove("over");
  node.ondrop = event => { event.preventDefault(); place(date, time); };
  return node;
}

// ---- To-do list ----

function describe(task) {
  if (task.repeat === "once") {
    return task.date ? `${format(task.date, { day: "numeric", month: "short" })}${task.time ? ` ${task.time}` : ""}` : "";
  }
  const days = task.date && ["weekly", "twice"].includes(task.repeat) ? ` · ${task.days.map(d => DAYS[d]).join(" & ")}` : "";
  return `${REPEATS[task.repeat]}${days}${task.date && task.time ? ` · ${task.time}` : ""}${task.date ? "" : " · no day yet"}`;
}

function row(task) {
  const once = task.repeat === "once";
  const done = once && Object.keys(task.done || {}).length > 0;
  const name = draggable(button("", () => pickUp(task.id), { className: "task" }), task.id, null, false);
  name.append(element("span", { textContent: task.title }), element("small", { textContent: describe(task) }));
  name.setAttribute("aria-pressed", picked?.id === task.id && !picked.orig);
  const item = element("li", { className: done ? "done" : "" });
  if (once) {
    const box = element("input", { type: "checkbox", checked: done, ariaLabel: `Done: ${task.title}`,
      onchange: () => toggleDone(task, Object.keys(task.done || {})[0] || task.date || todayKey()) });
    item.append(box);
  } else {
    item.append(element("span", { className: "loop", textContent: "↻", ariaHidden: "true" }));
  }
  item.append(name, button("⋯", () => openEditor(task.id), { className: "more", ariaLabel: `Edit ${task.title}` }));
  return item;
}

function renderLists() {
  const today = todayKey();
  const done = t => t.repeat === "once" && Object.keys(t.done || {}).length > 0;
  const open = tasks.filter(t => !done(t));
  const groups = [
    ["Needs a new time", open.filter(t => isMissed(t, today))],
    ["Needs a time", open.filter(t => !t.date)],
    ["Repeating", open.filter(t => t.date && t.repeat !== "once")],
  ];
  const nodes = groups.filter(([, list]) => list.length)
    .flatMap(([title, list]) => [element("h3", { textContent: title }), element("ul", { className: "todo" }, ...list.map(row))]);
  const folded = [["Planned", open.filter(t => t.date && t.repeat === "once" && !isMissed(t, today))], ["Done", tasks.filter(done)]];
  for (const [title, list] of folded) {
    if (!list.length) continue;
    const box = element("details", { open: renderLists.open?.has(title) },
      element("summary", { textContent: `${title} (${list.length})` }), element("ul", { className: "todo" }, ...list.map(row)));
    box.ontoggle = () => (renderLists.open ||= new Set())[box.open ? "add" : "delete"](title);
    nodes.push(box);
  }
  if (!tasks.length) nodes.push(element("p", { textContent: "Nothing yet. Type one thing above and press Enter." }));
  $("lists").replaceChildren(...nodes);
}

// ---- Calendar ----

function chip(o) {
  const { task } = o;
  const open = draggable(button("", () => openEditor(task.id, o), { className: "open" }),
    task.id, o.orig, task.repeat !== "once");
  open.append(element("span", { textContent: `${task.repeat === "once" ? "" : "↻ "}${task.title}` }));
  if (o.time) open.append(element("small", { textContent: o.time }));
  open.title = `${task.title}${o.time ? ` at ${o.time}` : ""}`;
  const box = element("input", { type: "checkbox", checked: o.done, ariaLabel: `Done: ${task.title}`,
    onchange: () => toggleDone(task, o.orig) });
  return element("div", { className: `chip${o.done ? " done" : ""}` }, box, open);
}

// Things that overlap sit side by side: returns each with its lane and lane count.
function lanes(list) {
  const placed = [];
  let cluster = [], ends = [], until = 0;
  const close = () => { cluster.forEach(c => c.of = ends.length); cluster = []; ends = []; };
  for (const o of list) {
    const start = minutesOf(o.time), end = start + Math.max(o.task.length, 30);
    if (start >= until) close();
    let lane = ends.findIndex(e => e <= start);
    if (lane < 0) lane = ends.length;
    ends[lane] = end;
    until = Math.max(until, end);
    const entry = { o, start, end, lane };
    cluster.push(entry);
    placed.push(entry);
  }
  close();
  return placed;
}

function timeGrid(keys, from, to) {
  const today = todayKey();
  const head = element("div", { className: "line head" }, element("span", { className: "hours" }));
  const anytime = element("div", { className: "line anytime" }, element("span", { className: "hours", textContent: "Any time" }));
  const hours = element("div", { className: "hours" });
  const body = element("div", { className: "line" }, hours);
  for (let m = from; m < to; m += 60) hours.append(element("span", { textContent: timeOf(m), style: `height:${SLOT * 2}px` }));
  for (const key of keys) {
    const plan = dayPlan(tasks, key);
    const isToday = key === today ? " is-today" : "";
    head.append(button(format(key, { weekday: "short", day: "numeric" }), () => show("day", key), { className: "col" + isToday }));

    const top = dropTarget(element("div", { className: "col" }), key, null);
    top.append(...plan.filter(o => !o.time).map(chip));
    top.append(button("+", () => picked ? place(key, null) : openNew(key, null),
      { className: "slot", ariaLabel: `Any time on ${format(key, { dateStyle: "full" })}` }));
    anytime.append(top);

    const column = element("div", { className: "col times" + isToday });
    for (let m = from; m < to; m += 30) {
      const time = timeOf(m);
      const slot = button("", () => picked ? place(key, time) : openNew(key, time), { className: "slot", style: `height:${SLOT}px` });
      slot.ariaLabel = `${format(key, { dateStyle: "full" })} at ${time}`;
      slot.title = time;
      column.append(dropTarget(slot, key, time));
    }
    // Things that began before this half but run into it are drawn clipped.
    const timed = plan.filter(o => o.time && minutesOf(o.time) < to && minutesOf(o.time) + o.task.length > from);
    for (const { o, start, end, lane, of } of lanes(timed)) {
      const node = chip(o);
      const top = Math.max(start, from), bottom = Math.min(end, to);
      node.style.cssText = `top:${(top - from) / 30 * SLOT}px;height:${(bottom - top) / 30 * SLOT - 2}px;` +
        `left:${lane / of * 100}%;width:${100 / of}%`;
      column.append(node);
    }
    if (isToday && minutesNow() >= from && minutesNow() < to) {
      column.append(element("div", { className: "now", style: `top:${(minutesNow() - from) / 30 * SLOT}px` }));
    }
    body.append(column);
  }
  const scroller = element("div", { className: "scroll" }, body);
  return element("div", { className: `timegrid days-${keys.length}` }, head, anytime, scroller);
}

function monthGrid() {
  const first = cursor.slice(0, 8) + "01";
  const start = addDays(first, -((weekdayOf(first) + 6) % 7));
  const grid = element("div", { className: "month" }, ...[1, 2, 3, 4, 5, 6, 0].map(d => element("strong", { textContent: DAYS[d] })));
  for (let i = 0; i < 42; i++) {
    const key = addDays(start, i);
    if (i >= 35 && key.slice(0, 7) !== cursor.slice(0, 7)) break;
    const cell = dropTarget(element("div", { className: "cell" }), key, undefined);
    if (key.slice(0, 7) !== cursor.slice(0, 7)) cell.classList.add("outside");
    if (key === todayKey()) cell.classList.add("is-today");
    const number = button(String(dateOf(key).getDate()), () => picked ? place(key, undefined) : show("day", key),
      { className: "number", ariaLabel: format(key, { dateStyle: "full" }) });
    cell.append(number, ...dayPlan(tasks, key).map(chip));
    cell.onclick = event => { if (event.target === cell) picked ? place(key, undefined) : show("day", key); };
    grid.append(cell);
  }
  return grid;
}

const weekStart = key => addDays(key, -((weekdayOf(key) + 6) % 7)); // Monday.

function show(nextView, key = cursor) {
  view = nextView;
  cursor = key;
  localStorage.setItem(STORE + "-view", view);
  render();
}

function step(direction) {
  if (view === "month") cursor = addMonths(cursor, direction);
  else if (view === "week") cursor = addDays(cursor, 7 * direction);
  else if (view === "day") cursor = addDays(cursor, direction);
  else {
    if (half === (direction > 0 ? 1 : 0)) cursor = addDays(cursor, direction);
    half = 1 - half;
  }
  render();
}

function renderCalendar() {
  for (const node of $("views").children) node.toggleAttribute("aria-current", node.value === view);
  const full = { weekday: "long", day: "numeric", month: "long" };
  const monday = weekStart(cursor);
  $("range").textContent = {
    half: () => `${format(cursor, full)}, ${half ? "afternoon and evening" : "night and morning"}`,
    day: () => format(cursor, full),
    week: () => `${format(monday, { day: "numeric", month: "short" })} to ${format(addDays(monday, 6), { day: "numeric", month: "short", year: "numeric" })}`,
    month: () => format(cursor, { month: "long", year: "numeric" }),
  }[view]();

  const scroller = $("grid").querySelector(".scroll");
  const scrolled = scroller?.scrollTop;
  $("grid").replaceChildren(view === "month" ? monthGrid()
    : view === "week" ? timeGrid([0, 1, 2, 3, 4, 5, 6].map(i => addDays(monday, i)), 0, 1440)
    : view === "day" ? timeGrid([cursor], 0, 1440)
    : timeGrid([cursor], half * 720, half * 720 + 720));
  // Keep the scroll position across redraws; start a new view at the useful part.
  const key = `${view}${view === "half" ? half : ""}`;
  const next = $("grid").querySelector(".scroll");
  if (next) next.scrollTop = key === scrollKey ? scrolled : { day: 14, week: 14, half0: 12, half1: 0 }[key] * SLOT;
  scrollKey = key;
}

function renderFocus() {
  const { now, next } = nowAndNext(tasks, todayKey(), minutesNow());
  const part = (label, o) => element("span", {}, element("strong", { textContent: `${label}: ` }),
    `${o.task.title} (${o.time}) `, button("Done ✓", () => toggleDone(o.task, o.orig)));
  const parts = [now && part("Now", now), next && part(now ? "Then" : "Next", next)].filter(Boolean);
  $("focus").replaceChildren(...(parts.length ? parts : ["Nothing timed for the rest of today. Pick one small thing from your list."]));
}

function renderPicked() {
  const task = picked && find(picked.id);
  $("picked").hidden = !task;
  document.body.classList.toggle("placing", Boolean(task));
  if (!task) return;
  $("picked").replaceChildren(element("span", { textContent: `Now click a time for “${task.title}”.` }),
    button("Cancel", () => { picked = null; render(); }));
}

function render() {
  renderFocus();
  renderLists();
  renderPicked();
  renderCalendar();
}

// ---- Editor ----

let editing = null; // { task, occurrence, isNew }

function openNew(date, time) {
  openEditor(null, null, { id: crypto.randomUUID(), title: "", repeat: "once", date, time, length: 30 });
}

function openEditor(id, occurrence = null, fresh = null) {
  const task = fresh || find(id);
  editing = { task, occurrence, isNew: Boolean(fresh) };
  const repeats = task.repeat !== "once";
  $("e-title").value = task.title;
  $("e-repeat").value = task.repeat;
  // For a repeat opened from the list, the day shown is when it starts.
  $("e-date").value = (occurrence && !repeats ? occurrence.date : task.date) || "";
  $("e-time").value = (occurrence && !repeats ? occurrence.time : task.time) || "";
  $("e-length").value = task.length;
  for (const box of $("e-days").querySelectorAll("input")) box.checked = Boolean(task.days?.includes(Number(box.value)));
  $("e-warning").hidden = true;
  $("e-done").hidden = !occurrence;
  $("e-done").textContent = occurrence?.done ? "Not done" : "Done ✓";
  $("e-move").hidden = !occurrence;
  $("e-move").textContent = repeats ? "Move just this one" : "Move";
  $("e-skip").hidden = !occurrence || !repeats;
  $("e-clear").hidden = fresh !== null || !task.date;
  $("e-delete").hidden = fresh !== null;
  $("e-delete").textContent = repeats ? "Delete all repeats" : "Delete";
  syncEditor();
  $("editor").showModal();
}

function syncEditor() {
  const repeat = $("e-repeat").value;
  $("e-days").hidden = repeat !== "weekly" && repeat !== "twice";
  $("e-date-label").textContent = repeat === "once" ? "Day" : repeat === "yearly" ? "Date (birthday, anniversary)" : "Starting";
}

function save(event) {
  const repeat = $("e-repeat").value;
  const date = $("e-date").value || null;
  const time = $("e-time").value || null;
  let days = [...$("e-days").querySelectorAll(":checked")].map(box => Number(box.value));
  const want = repeat === "twice" ? 2 : 1;
  if (date && (repeat === "weekly" || repeat === "twice")) {
    if (!days.length) days = defaultDays(repeat, date);
    if (days.length !== want) {
      event.preventDefault();
      $("e-warning").textContent = `Pick ${want === 2 ? "two days" : "one day"}.`;
      $("e-warning").hidden = false;
      return;
    }
  }
  const { task, isNew } = editing;
  const next = { ...task, title: $("e-title").value.trim(), repeat, date, time, days, length: Number($("e-length").value) };
  // A changed pattern makes earlier one-off moves meaningless.
  if (repeat !== task.repeat || date !== task.date || time !== task.time || String(days) !== String(task.days)) next.moved = {};
  if (isNew) commit([...tasks, next], `Added ${next.title}`);
  else replace(next, `Saved ${next.title}`);
}

function closeThen(action) {
  return () => { $("editor").close(); action(editing); };
}

// ---- Set up ----

for (const select of [$("repeat"), $("e-repeat")]) {
  select.append(...Object.entries(REPEATS).map(([value, textContent]) => element("option", { value, textContent })));
}
$("e-length").append(...[[15, "15 minutes"], [30, "30 minutes"], [60, "1 hour"], [90, "1½ hours"], [120, "2 hours"], [180, "3 hours"], [240, "4 hours"]]
  .map(([value, textContent]) => element("option", { value, textContent })));
$("e-days").append(...[1, 2, 3, 4, 5, 6, 0].map(d =>
  element("label", { className: "day" }, element("input", { type: "checkbox", value: d }), DAYS[d])));
$("views").append(...Object.entries(VIEWS).map(([value, textContent]) => button(textContent, () => show(value), { value })));

$("add").onsubmit = event => {
  event.preventDefault();
  const title = $("title").value.trim();
  const task = { id: crypto.randomUUID(), title, repeat: $("repeat").value, date: null, time: null, length: 30 };
  $("add").reset();
  commit([...tasks, task], `Added ${title}`);
};
$("prev").onclick = () => step(-1);
$("next").onclick = () => step(1);
$("today").onclick = () => { half = minutesNow() < 720 ? 0 : 1; scrollKey = ""; show(view, todayKey()); };
$("undo").onclick = () => {
  tasks = previous;
  localStorage.setItem(STORE, JSON.stringify(tasks));
  $("status").hidden = true;
  render();
};
$("e-repeat").onchange = syncEditor;
$("edit").onsubmit = save;
$("e-close").onclick = () => $("editor").close();
$("e-done").onclick = closeThen(({ task, occurrence }) => toggleDone(task, occurrence.orig));
$("e-move").onclick = closeThen(({ task, occurrence }) => pickUp(task.id, occurrence.orig, task.repeat !== "once"));
$("e-skip").onclick = closeThen(({ task, occurrence }) =>
  replace(moveOne(task, occurrence.orig, null, null), `Skipped ${task.title} this time`));
$("e-clear").onclick = closeThen(({ task }) =>
  replace({ ...task, date: null, time: null, moved: {} }, `${task.title} is back on your list`));
$("e-delete").onclick = closeThen(({ task }) => commit(tasks.filter(t => t.id !== task.id), `Deleted ${task.title}`));
addEventListener("keydown", event => {
  if (event.key === "Escape" && picked && !$("editor").open) { picked = null; render(); }
});
// Another tab changed the plan.
addEventListener("storage", event => { if (event.key === STORE) { tasks = load(); previous = null; $("status").hidden = true; render(); } });
// Move the "now" line along, but never in the middle of a drag.
setInterval(() => { if (!picked) render(); }, 60000);
render();
