// The Events page: the Plan page's events as cards. They share its list, where
// new ones are added at the end, so the cards show it back to front. Dragging a
// card rewrites that order.

const $ = id => document.getElementById(id);
const GLYPHS = { birthday: "🎂", anniversary: "💍", festival: "🎉" };
// A death anniversary is marked with a candle, not the ring of a wedding anniversary.
const glyphOf = (kind, dead) => (dead && kind === "anniversary" ? "🕯️" : GLYPHS[kind]);

function element(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function load() {
  return (store.get("tasks") || []).map(t => upgrade(t, () => crypto.randomUUID()));
}

const shortDay = key => dateOf(key).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short", year: "numeric" });

function summary(task, today, minutes) {
  const parts = task.repeat === "once" ? [] : [REPEATS[task.repeat]];
  if (task.repeat === "once" && task.due) {
    const late = isOverdue(task, today, minutes);
    parts.push(`${late ? "Was due" : "Finish by"} ${shortDay(task.due)}${task.dueTime ? ` ${task.dueTime}` : ""}`);
  }
  if (task.repeat === "once" && effortText(task)) parts.push(`Takes ${effortText(task)}`);
  if (task.repeat === "once" && task.places.length > 1) parts.push(`${task.places.length} times${timeAllocated(task) ? `, ${minutesText(timeAllocated(task))} in all` : ""}`);
  const at = nextOccurrence(task, today);
  parts.push(at ? `${at.date < today ? "Was on" : "On"} ${shortDay(at.date)}${at.time ? ` ${at.time}` : ""}` : "Not on calendar");
  return parts.join(" · ");
}

let confirmingDone = null; // The event whose Done button is waiting to be confirmed.

// An event as on the Plan page: its name and when, with Show, Done, Details and Delete along the bottom.
function card(task) {
  const now = new Date();
  const today = keyOf(now), minutes = now.getHours() * 60 + now.getMinutes();
  const href = `${$("open").dataset.plan}#todo=${encodeURIComponent(task.id)}`;
  const done = isDone(task);
  const name = element("a", { className: "task", href, draggable: false },
    element("span", { textContent: `${task.repeat === "once" ? "" : "↻ "}${task.title}` }),
    element("small", { textContent: summary(task, today, minutes), className: isOverdue(task, today, minutes) ? "late" : "" }));
  const item = element("li", { className: done ? "done" : "" });
  const show = () => {
    const actions = element("div", { className: "task-actions" });
    if (task.places.length) actions.append(element("a", { href: `${$("open").dataset.plan}#show=${encodeURIComponent(task.id)}`,
      textContent: task.repeat === "once" && task.places.length === 1 ? "Show" : "Show next", ariaLabel: `Show ${task.title} on the calendar`, draggable: false }));
    // Done, for a repeating event, is for the next one that comes. Marking it asks first; taking it back doesn't.
    const next = task.repeat === "once" ? null : nextOccurrence(task, today);
    if (task.repeat === "once" || next) {
      const marked = task.repeat === "once" ? task.done : Boolean(next.done);
      const mark = value => { confirmingDone = null; store.set("tasks", load().map(t => t.id === task.id ? withDone(t, next?.place.id, next?.orig, value) : t)); render(); };
      actions.append(confirmingDone === task.id && !marked
        ? confirmCapsule("Confirm Done", () => mark(true), () => { confirmingDone = null; render(); }, `Mark ${task.title} done`)
        : element("button", { type: "button", textContent: marked ? "✓ Done" : "Done", ariaPressed: String(marked),
            ariaLabel: `${marked ? "Mark not done" : "Mark done"}: ${task.title}`, onclick: () => { if (marked) return mark(false); confirmingDone = task.id; render(); } }));
    }
    // The goal it is for, which the Goal Shepherd counts it towards.
    if (!kindOf(task)) {
      const goal = element("select", { className: "goal-pick", ariaLabel: `Goal for ${task.title}`, title: "The goal this is for" },
        ...goalChoices(store.get("goals"), task).map(o => new Option(o.label, o.value, false, o.value === (task.goal || ""))));
      goal.onchange = () => { store.set("tasks", load().map(t => t.id === task.id ? { ...t, goal: goal.value || undefined } : t)); render(); };
      actions.append(goal);
    }
    actions.append(element("a", { href, textContent: "Details", ariaLabel: `Details of ${task.title}`, draggable: false }));
    // A small ✕ in the corner deletes the event, after asking.
    const remove = element("button", { type: "button", className: "remove", textContent: "✕", ariaLabel: `Delete ${task.title}`, title: "Delete", onclick: () => {
      const cancel = element("button", { type: "button", textContent: "Cancel", onclick: show });
      const confirm = element("button", { type: "button", className: "danger", textContent: "Delete", onclick: () => {
        store.set("tasks", load().filter(t => t.id !== task.id));
        render();
      } });
      item.append(element("span", { className: "confirm", role: "alert" },
        element("span", { textContent: "Delete this event and its scheduled times?" }), confirm, cancel));
      cancel.focus();
    } });
    item.replaceChildren(name, remove, actions);
  };
  show();
  return item;
}

// Festivals, in a section of their own: the coming ones by date, soonest first, and the
// ones that have gone by folded away below, the latest first. Unlike birthdays, their
// days change every year, so each is its own event on its own day.
function renderFestivals(tasks) {
  const today = keyOf(new Date());
  const list = tasks.filter(t => kindOf(t) === "festival").map(t => ({ t, at: nextOccurrence(t, today) }));
  const day = o => o.at?.date || "";
  const coming = list.filter(o => day(o) >= today).sort((a, b) => day(a).localeCompare(day(b)));
  const gone = list.filter(o => day(o) < today).sort((a, b) => day(b).localeCompare(day(a)));
  const nodes = [];
  if (coming.length) nodes.push(element("h3", { textContent: `Coming (${coming.length})` }), element("ul", { className: "todo" }, ...coming.map(o => card(o.t))));
  if (gone.length) nodes.push(element("details", { open: renderFestivals.open === true, ontoggle: event => { renderFestivals.open = event.target.open; } },
    element("summary", { textContent: `Gone by (${gone.length})` }), element("ul", { className: "todo" }, ...gone.map(o => card(o.t)))));
  $("festival-lists").replaceChildren(...nodes);
  $("festivals").hidden = !list.length;
}

// ---- Birthdays and anniversaries ----

const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
$("o-month").append(...MONTH_NAMES.map((name, i) => element("option", { value: i + 1, textContent: name })));

// One person's date as a card: the name, when it next falls, and the age it brings.
function occasionCard(record, today) {
  const next = nextOccasionDay(record, today);
  const years = record.year ? Number(next.slice(0, 4)) - record.year : 0;
  const when = `${record.what === "death" ? "Death anniversary · " : ""}${shortDay(next)}${next === today ? " (today)" : ""}${years > 0 ? ` · ${record.kind === "birthday" ? "turns" : "year"} ${years}` : ""}`;
  const item = element("li", { className: "item" });
  const show = () => {
    // Deleting, like changing the sort, asks first: the question is shown on the card, and Cancel puts it back.
    const ask = (question, yes, label, danger) => {
      item.querySelector(".confirm")?.remove();
      const cancel = element("button", { type: "button", textContent: "Cancel", onclick: show });
      const confirm = element("button", { type: "button", className: danger ? "danger" : "primary", textContent: label, onclick: yes });
      item.append(element("span", { className: "confirm", role: "alert" }, element("span", { textContent: question }), confirm, cancel));
      cancel.focus();
    };
    const remove = element("button", { type: "button", className: "icon", textContent: "✕", title: "Delete", ariaLabel: `Delete ${record.name}'s ${record.kind}`,
      onclick: () => ask(`Delete ${record.name}'s ${record.kind}, and its dates on the calendar?`, () => deleteOccasion(record), "Delete", true) });
    // Changing the sort corrects an entry Google's title gave the wrong one.
    const current = record.what === "death" ? "death" : record.kind;
    const change = element("select", { ariaLabel: `Change the sort of ${record.name}'s ${record.kind}`, title: "Change the sort", onchange: () => {
      const sort = change.value;
      if (!sort) return;
      ask(`Change ${record.name}'s ${SORTS[current].toLowerCase()} to a ${SORTS[sort].toLowerCase()}?`, () => changeOccasion(record, sort), "Change");
    } },
      element("option", { value: "", textContent: "Change to…" }),
      ...Object.entries(SORTS).filter(([value]) => value !== current).map(([value, text]) => element("option", { value, textContent: text })));
    item.replaceChildren(element("span", { className: "thumb", ariaHidden: "true" }, element("span", { className: "letter", textContent: glyphOf(record.kind, record.what === "death") })),
      element("span", { className: "name", textContent: record.name }),
      element("div", { className: "row" }, element("span", { className: "when muted", textContent: when }), change, remove));
  };
  show();
  return item;
}

const SORTS = { birthday: "Birthday", anniversary: "Wedding anniversary", death: "Death anniversary" };

// An entry made another sort: the same person and day, under a new id. The old id is
// ignored from now on, so that Google's event with the old reading doesn't bring it back
// as a second entry. If the new sort is already listed, the old one just goes.
function changeOccasion(record, sort) {
  if (!SORTS[sort]) return;
  const kind = sort === "birthday" ? "birthday" : "anniversary";
  const what = sort === "death" ? "death" : "";
  const id = `${what || kind}|${record.name.toLowerCase()}|${String(record.month).padStart(2, "0")}-${String(record.day).padStart(2, "0")}`;
  const { what: _old, ...rest } = record;
  const prefs = store.get("prefs") || {};
  store.set("prefs", { ...prefs, occasionsIgnored: [...new Set([...(prefs.occasionsIgnored || []).filter(i => i !== id), record.id])] });
  const others = (store.get("occasions") || []).filter(r => r.id !== record.id);
  store.set("occasions", others.some(r => r.id === id) ? others : [...others, { ...rest, id, kind, ...(what && { what }) }]);
  renderPeople();
}

// Taken off the list, never put back by Google Calendar, and off the calendar too.
function deleteOccasion(record) {
  const prefs = store.get("prefs") || {};
  store.set("prefs", { ...prefs, occasionsIgnored: [...new Set([...(prefs.occasionsIgnored || []), record.id])] });
  store.set("occasions", (store.get("occasions") || []).filter(r => r.id !== record.id));
  const doomed = new Set(tasksOfOccasion(load(), record.id).map(t => t.id));
  if (doomed.size) store.set("tasks", load().filter(t => !doomed.has(t.id)));
  renderPeople();
  render();
}

renderPeople.closed = new Set(); // The lists folded away.
function renderPeople() {
  const today = keyOf(new Date());
  const records = updateOccasions(store, load());
  // Wedding anniversaries and death anniversaries are listed apart.
  const sorts = { Birthdays: r => r.kind === "birthday", "Wedding anniversaries": r => r.kind === "anniversary" && r.what !== "death", "Death anniversaries": r => r.what === "death" };
  const lists = Object.entries(sorts).map(([title, is]) => [title, records.filter(is)
    .sort((a, b) => nextOccasionDay(a, today).localeCompare(nextOccasionDay(b, today)) || a.name.localeCompare(b.name))]).filter(([, list]) => list.length);
  $("people-lists").replaceChildren(...(lists.length ? lists : [element("p", { className: "muted", textContent: "None yet." })]).map(entry => !Array.isArray(entry) ? entry :
    // Each list folds away on its own; all are open to begin with.
    element("details", { open: !renderPeople.closed.has(entry[0]), ontoggle: event => renderPeople.closed[event.target.open ? "delete" : "add"](entry[0]) },
      element("summary", { textContent: `${entry[0]} (${entry[1].length})` }),
      element("ul", { className: "items cards" }, ...entry[1].map(r => occasionCard(r, today))))));
}

// A festival is an all day event of its own on its own day, as one copied from Google Calendar is: its day
// changes every year. Without a year, it is put on the next time that day comes.
function addFestival(name, month, day, year, warn) {
  const today = keyOf(new Date());
  const on = y => `${y}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  year ||= Number(today.slice(0, 4)) + (on(Number(today.slice(0, 4))) < today ? 1 : 0);
  if (day > daysInMonth(year, month - 1)) return warn(`${MONTH_NAMES[month - 1]} ${year} has no day ${day}.`);
  const tasks = load();
  if (tasks.some(t => kindOf(t) === "festival" && t.title.toLowerCase() === name.toLowerCase() && t.places.some(p => p.date === on(year)))) return warn("That one is already on the list.");
  const task = { id: crypto.randomUUID(), title: name, repeat: "once", length: 60, due: null, dueTime: null, done: false, details: null, kind: "festival", places: [] };
  store.set("tasks", [...store.get("tasks") || [], addPlace(task, on(year), null, () => crypto.randomUUID())]);
  warn("");
  $("o-name").value = $("o-day").value = $("o-year").value = "";
  render();
}

$("add-occasion").onsubmit = event => {
  event.preventDefault();
  const name = $("o-name").value.trim();
  const month = Number($("o-month").value);
  const day = Number($("o-day").value);
  const year = $("o-year").value ? Number($("o-year").value) : null;
  const warn = text => { $("o-warning").textContent = text; $("o-warning").hidden = !text; };
  const chosen = $("o-kind").value;
  if (!name) return warn(chosen === "festival" ? "Write the name of the festival." : "Write who it is for.");
  if (!(day >= 1 && day <= daysInMonth(2024, month - 1))) return warn(`${MONTH_NAMES[month - 1]} has no day ${day || ""}.`.replace(" .", "."));
  if (chosen === "festival") return addFestival(name, month, day, year, warn);
  // "Death anniversary" is an anniversary of its own sort.
  const kind = chosen === "birthday" ? "birthday" : "anniversary";
  const what = chosen === "death" ? "death" : "";
  const id = `${what || kind}|${name.toLowerCase()}|${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  const records = store.get("occasions") || [];
  if (records.some(r => r.id === id)) return warn("That one is already on the list.");
  // One added by hand is wanted again even if it was deleted before.
  const prefs = store.get("prefs") || {};
  if ((prefs.occasionsIgnored || []).includes(id)) store.set("prefs", { ...prefs, occasionsIgnored: prefs.occasionsIgnored.filter(i => i !== id) });
  store.set("occasions", [...records, { id, kind, ...(what && { what }), name, month, day, year, note: "", source: "manual", added: Date.now() }]);
  warn("");
  $("o-name").value = $("o-day").value = $("o-year").value = "";
  renderPeople();
};

// A to-do is an event that has no place on the calendar yet.
$("new-todo").onsubmit = event => {
  event.preventDefault();
  const title = $("todo-title").value.trim();
  if (!title) return;
  const task = { id: crypto.randomUUID(), title, repeat: "once", length: 30, due: null, dueTime: null, done: false, places: [] };
  store.set("tasks", [...store.get("tasks") || [], task]);
  $("todo-title").value = "";
  render();
};

function render() {
  const everything = load().reverse();
  renderFestivals(everything);
  renderPeople();
  const tasks = everything.filter(t => !kindOf(t));
  const today = keyOf(new Date());
  // Events not on the calendar are to-dos. Those on the calendar are pending from today on, and past before it.
  const open = tasks.filter(t => !isDone(t));
  const todos = open.filter(isTodo);
  const pending = open.filter(t => t.places.length && !isPast(t, today));
  const past = tasks.filter(t => isPast(t, today));
  const finished = tasks.filter(t => isDone(t) && !isPast(t, today));
  const nodes = [];
  const timeline = (title, id, list, mode, folds) => {
    if (!list.length) return;
    const box = element("div", { id });
    const draw = () => drawTimeline(box, timelineOf(list, mode, today), card, mode, today);
    if (!folds) { nodes.push(element("h3", { textContent: `${title} (${list.length})` }), box); return draw(); }
    const details = element("details", { open: render.open?.has(title) }, element("summary", { textContent: `${title} (${list.length})` }), box);
    details.ontoggle = () => (render.open ||= new Set())[details.open ? "add" : "delete"](title);
    nodes.push(details);
    if (details.open) draw(); else details.addEventListener("toggle", () => details.open && draw(), { once: true });
  };
  timeline("To-dos", "tl-todos", todos, "todos", false);
  timeline("Pending events", "tl-pending", pending, "pending", false);
  timeline("Past events", "tl-past", past, "past", true);
  timeline("Done", "tl-done", finished, "done", true);
  $("open").replaceChildren(...nodes);
  $("finished").hidden = true;
  $("empty").hidden = everything.length > 0;
}

addEventListener("store", event => { if (event.detail === "tasks" || event.detail === "occasions" || event.detail === "gcal") render(); });
render();
