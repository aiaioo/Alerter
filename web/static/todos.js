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

function card(task, sortable = true) {
  const now = new Date();
  const today = keyOf(now), minutes = now.getHours() * 60 + now.getMinutes();
  const href = `${$("open").dataset.plan}#todo=${encodeURIComponent(task.id)}`;
  const picture = element("a", { className: "thumb", href, tabIndex: -1, draggable: false },
    element("span", { className: "letter", textContent: glyphOf(kindOf(task), DEATH.test(task.title)) || (task.repeat !== "once" ? "↻" : [...task.title][0].toUpperCase()) }));
  picture.setAttribute("aria-hidden", "true");
  const name = element("a", { className: "name", href, textContent: task.title, draggable: false });
  const meta = element("span", { className: isOverdue(task, today, minutes) ? "late" : "muted", textContent: summary(task, today, minutes) });
  const item = element("li", { className: "item" });
  item.dataset.id = task.id;
  // The occasions are listed by date, so only the others can be put in an order.
  const grip = sortable ? gripFor(item, task.title, keepOrder) : null;
  if (sortable) item.onpointerdown = event => startDrag(item, event, keepOrder);
  const show = () => {
    const remove = element("button", { type: "button", className: "close", textContent: "✕", title: "Delete", ariaLabel: `Delete ${task.title}`, onclick: () => {
      const cancel = element("button", { type: "button", textContent: "Cancel", onclick: show });
      const confirm = element("button", { type: "button", className: "danger", textContent: "Delete", onclick: () => {
        store.set("tasks", load().filter(t => t.id !== task.id));
        render();
      } });
      item.append(element("span", { className: "confirm", role: "alert" },
        element("span", { textContent: "Delete this event and its scheduled times?" }), confirm, cancel));
      remove.disabled = true;
      cancel.focus();
    } });
    // Done (for a repeating event, the next one's), and Show, which turns the Plan page's calendar to the event.
    const next = task.repeat === "once" ? null : nextOccurrence(task, today);
    const marked = task.repeat === "once" ? task.done : Boolean(next?.done);
    const buttons = element("span", { className: "card-actions" });
    if (task.repeat === "once" || next) buttons.append(element("button", { type: "button", textContent: marked ? "✓ Done" : "Done", ariaPressed: String(marked),
      ariaLabel: `${marked ? "Mark not done" : "Mark done"}: ${task.title}`,
      onclick: () => { store.set("tasks", load().map(t => t.id === task.id ? withDone(t, next?.place.id, next?.orig, !marked) : t)); render(); } }));
    if (task.places.length) buttons.append(element("a", { href: `${$("open").dataset.plan}#show=${encodeURIComponent(task.id)}`, textContent: "Show",
      ariaLabel: `Show ${task.title} on the calendar`, draggable: false }));
    item.replaceChildren(picture, name, meta, buttons, ...(grip ? [element("span", { className: "notch left" }, grip)] : []),
      element("span", { className: "notch right" }, remove));
  };
  show();
  return item;
}

// Saves the order the cards of one list are now in.
function keepOrder(list) {
  const tasks = load();
  const ids = [...list.children].map(node => node.dataset.id).reverse();
  const moved = ids.map(id => tasks.find(t => t.id === id)).filter(Boolean);
  // The other list's tasks stay where they are.
  store.set("tasks", tasks.map(t => ids.includes(t.id) ? moved.shift() : t));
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
  if (coming.length) nodes.push(element("h3", { textContent: `Coming (${coming.length})` }), element("ul", { className: "items cards" }, ...coming.map(o => card(o.t, false))));
  if (gone.length) nodes.push(element("details", { open: renderFestivals.open === true, ontoggle: event => { renderFestivals.open = event.target.open; } },
    element("summary", { textContent: `Gone by (${gone.length})` }), element("ul", { className: "items cards" }, ...gone.map(o => card(o.t, false)))));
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
    const remove = element("button", { type: "button", className: "close", textContent: "✕", title: "Delete", ariaLabel: `Delete ${record.name}'s ${record.kind}`, onclick: () => {
      const cancel = element("button", { type: "button", textContent: "Cancel", onclick: show });
      const confirm = element("button", { type: "button", className: "danger", textContent: "Delete", onclick: () => deleteOccasion(record) });
      item.append(element("span", { className: "confirm", role: "alert" },
        element("span", { textContent: `Delete ${record.name}'s ${record.kind}, and its dates on the calendar?` }), confirm, cancel));
      remove.disabled = true;
      cancel.focus();
    } });
    // Changing the sort corrects an entry Google's title gave the wrong one.
    const current = record.what === "death" ? "death" : record.kind;
    const change = element("select", { ariaLabel: `Change the sort of ${record.name}'s ${record.kind}`, title: "Change the sort", onchange: () => changeOccasion(record, change.value) },
      element("option", { value: "", textContent: "Change to…" }),
      ...Object.entries(SORTS).filter(([value]) => value !== current).map(([value, text]) => element("option", { value, textContent: text })));
    item.replaceChildren(element("span", { className: "thumb", ariaHidden: "true" }, element("span", { className: "letter", textContent: glyphOf(record.kind, record.what === "death") })),
      element("span", { className: "name", textContent: record.name }), element("span", { className: "muted", textContent: when }),
      change, element("span", { className: "notch right" }, remove));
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

function renderPeople() {
  const today = keyOf(new Date());
  const records = updateOccasions(store, load());
  // Wedding anniversaries and death anniversaries are listed apart.
  const sorts = { Birthdays: r => r.kind === "birthday", "Wedding anniversaries": r => r.kind === "anniversary" && r.what !== "death", "Death anniversaries": r => r.what === "death" };
  const lists = Object.entries(sorts).map(([title, is]) => [title, records.filter(is)
    .sort((a, b) => nextOccasionDay(a, today).localeCompare(nextOccasionDay(b, today)) || a.name.localeCompare(b.name))]).filter(([, list]) => list.length);
  $("people-lists").replaceChildren(...(lists.length ? lists : [element("p", { className: "muted", textContent: "None yet." })]).map(entry => !Array.isArray(entry) ? entry :
    element("section", {}, element("h3", { textContent: `${entry[0]} (${entry[1].length})` }),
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
    const draw = () => drawTimeline(box, timelineOf(list, mode, today), t => card(t, false), mode, today);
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
