// The Plan page: an event list beside a calendar. Everything is kept in the
// user's account (store.js). Dates and repeats are worked out in plan-core.js.

const $ = id => document.getElementById(id);
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const VIEWS = { three: "Three hours", quarter: "Quarter day", half: "Half day", day: "Day", week: "Week", month: "Month" };
const SPANS = { three: 180, quarter: 360, half: 720 }; // Minutes shown by the part-day views.
let HOUR = 64; // Height in pixels of an hour: taller when fewer are shown.
const GUTTER = 14; // Left free beside the cards, to pick a time that is already taken.
const narrow = matchMedia("(max-width: 820px)");

function element(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}
const button = (textContent, onclick, props = {}) => element("button", { type: "button", textContent, onclick, ...props });
const format = (key, options) => dateOf(key).toLocaleDateString(undefined, options);
const todayKey = () => keyOf(new Date());
const newId = () => crypto.randomUUID();
// The first line, cut short, for messages about a long event.
const shortName = ({ title }) => { const line = title.split("\n")[0]; return line.length > 40 ? `${line.slice(0, 40)}…` : line; };
const lengthName = m => m < 60 ? `${m} minutes` : `${Math.floor(m / 60)}${["", "¼", "½", "¾"][m % 60 / 15] ?? ""} hour${m === 60 ? "" : "s"}`;
const minutesNow = () => new Date().getHours() * 60 + new Date().getMinutes();

// Actuals saved when weeks began on Sunday are moved to weeks that begin on Monday.
{
  const saved = store.get("actuals"), moved = typeof mondayWeeks === "function" ? mondayWeeks(saved) : saved;
  if (moved !== saved) store.set("actuals", moved);
}
// How long an event made by clicking the calendar is, in minutes.
const NEW_LENGTH = 30;
// The longest slot an estimate gives an event dragged onto the calendar, in minutes.
const MOST_LENGTH = 180;
// How long the slot is for an event put on the calendar from the list: what is left of its estimate in hours (up to
// three hours, in quarter hours), else half an hour (or as long as its last time on the calendar). A one-time event's earlier times on the calendar count against it.
function slotLength(task) {
  const left = task.hours > 0 ? task.hours * 60 - (task.repeat === "once" ? timeAllocated(task) ?? 0 : 0) : 0;
  if (left >= 15) return Math.min(MOST_LENGTH, Math.round(left / 15) * 15);
  // With no estimate, another time is as long as the last one.
  return task.hours > 0 ? NEW_LENGTH : task.places.filter(p => p.time).at(-1)?.length ?? NEW_LENGTH;
}
let tasks = load();
// A narrow screen starts on the Day view and a wide one on the Week view. A view chosen since is remembered for that width alone,
// so that one chosen on a computer is not carried to a phone.
const widthName = () => narrow.matches ? "narrow" : "wide";
const defaultView = () => narrow.matches ? "day" : "week";
function savedView() {
  const saved = store.get("prefs")?.views?.[widthName()];
  return VIEWS[saved] ? saved : defaultView();
}
let view = savedView();
// A link into the page says what to show; without one, the mode is chosen by how far the week is planned (weekplan.js).
const openedWith = location.hash;
let cursor = todayKey();
let from = 0; // Where a part-day view starts, in minutes.
let following = true; // Whether "Three hours" moves along with the clock.
let picked = null; // { id, move } while something waits to be placed; move is null for a new place.
let selected = null; // { date, time } while a place waits for something.
let resizing = false;
let previous = null;
let scrollKey = "";

function load() {
  return (store.get("tasks") || []).map(t => withTotal(upgrade(t, newId)));
}

// Every change goes through here, so that every change can be undone.
function commit(next, message) {
  previous = tasks;
  pending = null;
  tasks = next.map(withTotal);
  const saved = store.set("tasks", tasks);
  $("message").textContent = message;
  $("undo").hidden = false;
  $("status").hidden = false;
  clearTimeout(commit.timer);
  commit.timer = setTimeout(() => $("status").hidden = true, 8000);
  render();
  return saved;
}
const find = id => tasks.find(t => t.id === id);
const replace = (task, message) => commit(tasks.map(t => t.id === task.id ? task : t), message);

// "move" is { placeId, orig, onlyThis } to move something already on the
// calendar, and null to add the event somewhere (else) on it.
function pickUp(id, move = null) {
  if (selected) {
    picked = { id, move };
    place(selected.date, selected.time);
  } else {
    picked = picked && picked.id === id && !picked.move && !move ? null : { id, move };
    render();
    // The calendar may be off screen, above the list.
    if (picked) $("picked").scrollIntoView({ block: "nearest" });
  }
}

// A click on an empty part of the calendar: put the picked thing there, or
// remember the place for the next event chosen.
// "goal" is the goal whose area was clicked, if any: the new event is for it.
function choose(date, time, goal) {
  // With a card held, a tap elsewhere only puts its grip away.
  if (held) { held = null; return renderCalendar(); }
  if (picked) return place(date, time);
  slot = { date, time, goal };
  const name = allGoals().find(g => g.id === goal)?.name;
  $("quick-when").textContent = `New event, ${format(date, { weekday: "short", day: "numeric", month: "short" })}${time ? ` at ${time}` : ""}${name ? `, for ${name}` : ""}`;
  $("quick").showModal();
  $("title").focus();
}
const isSelected = (date, time) => selected?.date === date && selected.time === time;

// Puts the picked or dragged thing on a day. A time of undefined (month view)
// keeps whatever time it already had.
function place(date, time) {
  const task = picked && find(picked.id);
  if (!task) return;
  const { move } = picked;
  const from = move && task.places.find(p => p.id === move.placeId);
  const old = from && (from.moved[move.orig] ?? from).time;
  const at = time === undefined ? old ?? null : time;
  picked = null;
  selected = null;
  // A new weekend or weekday repeat may start later than the day clicked.
  const lands = move ? date : firstDay(task.repeat, date);
  const when = `${lands === date ? "" : "starts "}${shortDay(lands)}${at ? ` at ${at}` : ""}`;
  // Another time for an event already on the calendar is as long as the last one; its own minutes are the total of them all.
  // It stays within the day.
  const session = { ...task, length: Math.min(slotLength(task), at ? 1440 - minutesOf(at) : 1440) };
  if (!move) replace({ ...addPlace(session, date, at, newId), length: task.length }, `${shortName(task)}: ${when}`);
  // Moving an event is saved at once, unless other people are in it: then it waits to be confirmed.
  else {
    const moved = move.onlyThis ? moveOne(task, from.id, move.orig, date, at) : movePlace(task, from.id, date, at);
    const apply = () => replace(moved, move.onlyThis ? `Moved this one to ${when}` : `${shortName(task)}: ${when}`);
    if (isCollaborative(task)) confirmMove(`Move ${move.onlyThis ? "this one " : ""}to ${when}? It is with ${task.people.map(p => p.name || p.email).join(", ")}.`, { id: task.id, placeId: from.id, date, task: moved }, apply);
    else apply();
  }
}

// A move waiting to be confirmed: the card is shown where it would go, with the capsule on it, and goes back only if the move
// is cancelled. { question, id, placeId, date (it would land on), task (as it would be), apply }.
let pending = null;
const shownTasks = () => pending ? tasks.map(t => t.id === pending.id ? pending.task : t) : tasks;
function confirmMove(question, which, apply) {
  pending = { question, ...which, apply };
  render();
  $("grid").querySelector(".pending-capsule .confirm-move")?.focus();
}
// A two-tone capsule on the card being moved: "Confirm Move" in red, and an ✕ to cancel.
function pendingNode() {
  const { question, apply } = pending;
  return element("div", { className: "pending-capsule", role: "group", ariaLabel: question, title: question },
    button("Confirm Move", () => { pending = null; apply(); }, { className: "confirm-move" }),
    button("✕", () => { pending = null; render(); }, { className: "cancel-move", ariaLabel: "Cancel the move", title: "Cancel the move" }));
}
addEventListener("keydown", event => { if (event.key === "Escape" && pending) { pending = null; render(); } });
// How dragging treats something already on the calendar.
const moveOf = o => ({ placeId: o.place.id, orig: o.orig, onlyThis: o.task.repeat !== "once" });

// Makes a node draggable and clickable as "this thing".
function draggable(node, id, move) {
  node.draggable = true;
  node.ondragstart = event => {
    picked = { id, move };
    // Where on the card it was grabbed (in minutes down from its top), so that the card's top, not the pointer, picks the time.
    const card = move && node.closest(".chip");
    if (card) picked.grab = (event.clientY - card.getBoundingClientRect().top) / HOUR * 60;
    // While an event is dragged, the events on the calendar let it through, so that it can be dropped over where it already is
    // (to move it by a quarter hour) or over another event. Not at once, or the browser would cancel the drag.
    setTimeout(() => picked && document.body.classList.add("dragging-event"));
    event.dataTransfer.setData("text/plain", find(id).title);
    // An event from the list is dragged as a small label held above and to the left of the pointer, so that it does not
    // cover the box showing where it would land.
    if (!move) {
      const tag = element("div", { className: "drag-tag", textContent: find(id).title });
      document.body.append(tag);
      event.dataTransfer.setDragImage(tag, tag.offsetWidth, tag.offsetHeight);
      setTimeout(() => tag.remove());
    }
    // Redrawing here would remove the node mid-drag and cancel the drag.
  };
  node.ondragend = () => { hideStrip(); document.body.classList.remove("dragging-event"); if (picked) { picked = null; render(); } };
  return node;
}

// While a task not yet done is dragged in "Add tasks", a strip at the calendar's edge takes it to the next week, or in the
// day view to the next day.
const nextStrip = element("div", { className: "next-week-strip", textContent: "Next week ›", hidden: true });
document.body.append(nextStrip);
let stripFor = null; // The occurrence being dragged that the strip is shown for.
function showStrip(o) {
  if (!adding || o.done || kindOf(o.task) || eventTypeOf(o.task) !== "task") return;
  stripFor = o;
  nextStrip.textContent = view === "day" ? "Next day ›" : "Next week ›";
  nextStrip.hidden = false;
  const grid = $("grid").getBoundingClientRect();
  nextStrip.style.left = `${Math.min(grid.right + 8, document.documentElement.clientWidth - nextStrip.offsetWidth)}px`;
  nextStrip.style.top = `${(Math.max(grid.top, 0) + Math.min(grid.bottom, innerHeight) - nextStrip.offsetHeight) / 2}px`;
}
function hideStrip() {
  stripFor = null;
  nextStrip.hidden = true;
  nextStrip.classList.remove("over");
}
const overStrip = event => {
  const over = document.elementFromPoint(event.clientX, event.clientY) === nextStrip;
  nextStrip.classList.toggle("over", over);
  return over;
};
nextStrip.ondragover = event => { if (picked) { event.preventDefault(); nextStrip.classList.add("over"); } };
nextStrip.ondragleave = () => nextStrip.classList.remove("over");
nextStrip.ondrop = event => {
  event.preventDefault();
  const o = stripFor;
  hideStrip();
  document.body.classList.remove("dragging-event");
  if (o) moveOn(o);
};

// Moves an occurrence (of a repeat, that one alone) on: in the day view to the day after its own, else to the week after,
// and to today or this week if that is gone by. It takes the first day there with a free time near its own, between waking
// and bed. A card with no time keeps its weekday, in a week.
function moveOn(o) {
  const today = todayKey(), byDay = view === "day";
  let days;
  if (byDay) {
    const next = addDays(o.date, 1);
    days = [next > today ? next : today];
  } else {
    const next = addDays(weekStart(o.date), 7), monday = next > weekStart(today) ? next : weekStart(today);
    days = [0, 1, 2, 3, 4, 5, 6].map(i => addDays(monday, i)).filter(day => day >= today);
  }
  const spot = o.time ? freeNear(days, o.time, o.length, day => dayFree(day, o))
    : { date: days.find(day => weekdayOf(day) === weekdayOf(o.date)) || days[0] };
  picked = spot && { id: o.task.id, move: moveOf(o) };
  if (spot) return place(spot.date, spot.time);
  render();
  $("message").textContent = `No free time within 2 hours of ${o.time} ${byDay ? `on ${shortDay(days[0])}` : "next week"}, so “${shortName(o.task)}” has not moved.`;
  $("undo").hidden = true;
  $("status").hidden = false;
  clearTimeout(commit.timer);
  commit.timer = setTimeout(() => $("status").hidden = true, 8000);
}

// A day's waking hours and what is already in them (events, getting ready, travel), apart from the card being moved.
function dayFree(day, moving) {
  const weekday = weekdayOf(day), shift = shiftOf(store.get("shifts"), day);
  const routine = withShift(routineOf(store.get("routine")), weekday, shift);
  const wake = timeMinutes(profileOn(routine, weekday).wake), bed = timeMinutes(routine.bed);
  const events = tasks.flatMap(t => occurrences(t, day))
    .filter(o => o.time && !(o.task.id === moving.task.id && o.place.id === moving.place.id && o.orig === moving.orig))
    .map(o => [minutesOf(o.time), minutesOf(o.time) + o.length]);
  const band = routineBand(store.get("routine"), weekday, shift);
  const taken = [...travelBands(goalsOn(day), weekday), ...(band ? [band] : [])].map(b => [b.start, b.end]);
  return { from: Math.max(wake, day === todayKey() ? minutesNow() : 0), to: bed > wake ? bed : 1440, busy: [...events, ...taken] };
}

// "time" may be a function of the event, for a drop part of the way down an hour.
function dropTarget(node, date, time) {
  node.ondragover = event => { if (picked) { event.preventDefault(); node.classList.add("over"); } };
  node.ondragleave = () => node.classList.remove("over");
  node.ondrop = event => { event.preventDefault(); place(date, typeof time === "function" ? time(event) : time); };
  return node;
}

// ---- Event list ----

const shortDay = key => format(key, { weekday: "short", day: "numeric", month: "short", year: "numeric" });

function describe(task) {
  const parts = task.repeat === "once" ? [] : [REPEATS[task.repeat]];
  if (task.repeat === "once" && task.due) {
    const late = isOverdue(task, todayKey(), minutesNow());
    parts.push(`${late ? "Was due" : "Finish by"} ${shortDay(task.due)}${task.dueTime ? ` ${task.dueTime}` : ""}`);
  }
  const at = nextOccurrence(task, todayKey());
  if (at) parts.push(`${at.date < todayKey() ? "Was on" : "On"} ${shortDay(at.date)}${at.time ? ` ${at.time}` : ""}`);
  if (task.repeat === "once" && task.places.length > 1) parts.push(`${task.places.length} times${timeAllocated(task) ? `, ${minutesText(timeAllocated(task))} in all` : ""}`);
  if (task.repeat === "once" && effortText(task)) parts.push(`Takes ${effortText(task)}`);
  return parts.join(" · ");
}

let confirmingDone = null; // The event whose Done button is waiting to be confirmed.
let sought = null; // The task a link asked to be shown in the list, till it has been.

function row(task) {
  const done = task.repeat === "once" && task.done;
  // With a place selected, choosing the event fills it; otherwise it opens.
  const choose = () => selected && !done ? pickUp(task.id) : openEditor(task.id);
  // One that names a goal as a link can't be a button, which may not hold a link; the buttons below it do what it does.
  const linked = shepherdSuggestions.titleParts(task.suggestion, task.title);
  const name = linked ? element("div", { className: "task", onclick: event => { if (!event.target.closest("a")) choose(); } })
    : button("", choose, { className: "task" });
  name.append(element("span", {}, task.repeat === "once" ? "" : "↻ ", ...(linked || [task.title])),
    element("small", { textContent: describe(task), className: isOverdue(task, todayKey(), minutesNow()) ? "late" : "" }));
  const actions = element("div", { className: "task-actions" });
  if (!done) {
    const insert = button("Insert", () => pickUp(task.id), { className: "insert", ariaLabel: `Insert ${shortName(task)}` });
    insert.setAttribute("aria-pressed", picked?.id === task.id && !picked.move);
    actions.append(insert);
  }
  if (task.places.length) {
    const label = task.repeat === "once" && task.places.length === 1 ? "Show" : "Show next";
    actions.append(button(label, () => {
      const o = showAfter(task, todayKey(), lastShown.get(task.id));
      if (!o) return;
      lastShown.set(task.id, o);
      reveal(o);
    }, { ariaLabel: `${label}: ${shortName(task)}` }));
  }
  // Done, for a repeating event, is for the next one that comes.
  const next = task.repeat === "once" ? null : nextOccurrence(task, todayKey());
  if (task.repeat === "once" || next) {
    const marked = task.repeat === "once" ? task.done : Boolean(next.done);
    // Marking done asks first; taking it back doesn't.
    const finish = () => { confirmingDone = null; replace(withDone(task, next?.place.id, next?.orig, true), `${shortName(task)}: done`); };
    actions.append(confirmingDone === task.id && !marked
      ? confirmCapsule("Confirm Done", finish, () => { confirmingDone = null; render(); }, `Mark ${shortName(task)} done`)
      : button(marked ? "✓ Done" : "Done", () => {
          if (marked) return replace(withDone(task, next?.place.id, next?.orig, false), `${shortName(task)}: not done`);
          confirmingDone = task.id;
          render();
        }, { className: "done-button", ariaPressed: String(marked), ariaLabel: `${marked ? "Mark not done" : "Mark done"}: ${shortName(task)}` }));
  }
  // The goal it is for, which the Goal Shepherd counts it towards.
  if (!kindOf(task)) {
    const goal = element("select", { className: "goal-pick", ariaLabel: `Goal for ${shortName(task)}`, title: "The goal this is for" },
      ...goalChoices(inGoalOrder(store.get("goals")), task).map(o => new Option(o.value ? o.label : "No goal", o.value, false, o.value === (task.goal || ""))));
    goal.dataset.task = task.id;
    // Saved as soon as it is changed: the dropdown's border flashes green once the server has it, red if it couldn't.
    goal.onchange = async () => {
      await replace({ ...task, goal: goal.value || undefined }, `${shortName(task)}: ${goal.value ? `for ${goal.selectedOptions[0].text}` : "no goal"}`);
      // The list was drawn afresh, so the dropdown is found again.
      const fresh = [...document.querySelectorAll("select.goal-pick")].find(s => s.dataset.task === task.id);
      if (!fresh) return;
      fresh.classList.remove("flash-saved", "flash-failed");
      void fresh.offsetWidth; // so that the flash starts over
      fresh.classList.add(document.getElementById("store-warning") ? "flash-failed" : "flash-saved");
    };
    actions.append(goal);
  }
  actions.append(button("Details", () => openEditor(task.id), { className: "details-button", ariaLabel: `Details of ${shortName(task)}` }));
  const item = element("li", { className: done ? "done" : "" }, name, actions);
  item.dataset.task = task.id;
  return done || narrow.matches ? item : draggable(item, task.id, null);
}

const lastShown = new Map(); // Where "Show next" got to for each event.
const chipKey = o => `${o.task.id} ${o.date} ${o.place.id} ${o.orig}`;

// Turns the calendar to an occurrence, scrolls to it and flashes it.
function reveal(o) {
  following = false;
  const size = SPANS[view];
  if (size && o.time) from = windowFor(size, minutesOf(o.time));
  show(view, o.date);
  const node = $("grid").querySelector(`.chip[data-key="${chipKey(o)}"]`);
  node?.classList.add("flash");
  const hours = $("grid").querySelector(".scroll");
  if (hours && node && hours.contains(node)) hours.scrollTop = node.offsetTop - hours.clientHeight / 2;
  // Move the page as little as possible, so the button stays under the pointer.
  (node ?? $("grid")).scrollIntoView({ block: "nearest" });
}

function renderLists() {
  const today = todayKey();
  // Birthdays, anniversaries and festivals are on the calendar, and listed on the Events page.
  const plain = tasks.filter(t => !kindOf(t));
  const open = plain.filter(t => !isDone(t));
  // Events not on the calendar are to-dos. Those on the calendar are pending from today on, and past before it.
  const todos = open.filter(isTodo);
  const past = plain.filter(t => isPast(t, today));
  const pending = open.filter(t => t.places.length && !isPast(t, today));
  const finished = plain.filter(t => isDone(t) && !isPast(t, today));
  // The lists that fold away. Those marked true are open; after that, as left.
  renderLists.open ||= new Set();
  const nodes = [];
  // The list with a sought task in it is drawn right through, and unfolded.
  const seek = (title, id, list) => {
    if (!sought || !list.some(t => t.id === sought)) return;
    shownOf[id] = Infinity;
    renderLists.open.add(title);
  };
  const timeline = (title, id, list, mode) => {
    if (!list.length) return;
    seek(title, id, list);
    const box = element("div", { id });
    nodes.push(element("h3", { textContent: `${title} (${list.length})` }), box);
    drawTimeline(box, timelineOf(list, mode, today), row, mode, today);
  };
  const folded = (title, id, list, mode) => {
    if (!list.length) return;
    seek(title, id, list);
    const box = element("div", { id });
    const details = element("details", { open: renderLists.open.has(title) }, element("summary", { textContent: `${title} (${list.length})` }), box);
    details.ontoggle = () => renderLists.open[details.open ? "add" : "delete"](title);
    nodes.push(details);
    if (details.open) drawTimeline(box, timelineOf(list, mode, today), row, mode, today);
    else details.addEventListener("toggle", () => details.open && drawTimeline(box, timelineOf(list, mode, today), row, mode, today), { once: true });
  };
  timeline("To-dos", "tl-todos", todos, "todos");
  timeline("Pending tasks and meetings", "tl-pending", pending, "pending");
  folded("Done", "tl-done", finished, "done");
  folded("Past events", "tl-past", past, "past");
  $("lists").replaceChildren(...nodes);
  $("no-todos").hidden = tasks.length > 0;
  $("how").hidden = !tasks.length;
  const occasions = tasks.length - plain.length;
  $("occasions").hidden = !occasions;
  $("occasions-count").textContent = occasions === 1 ? "1 birthday, anniversary or festival is kept" : `${occasions} birthdays, anniversaries and festivals are kept`;
  const found = sought && [...$("lists").querySelectorAll("li[data-task]")].find(li => li.dataset.task === sought);
  if (found) {
    sought = null;
    found.classList.add("flash-saved");
    // Once the lists are laid out.
    requestAnimationFrame(() => found.scrollIntoView({ block: "center" }));
  }
}

// ---- Calendar ----

// A finger can't drag a card as a mouse does, so on a narrow screen, while adding tasks, a first tap on a card on the hours
// puts a textured grip to its left, which is dragged to move it. A second tap opens the card.
let held = null; // The chipKey of the card with the grip.
function tapCard(o) {
  const key = chipKey(o);
  if (!narrow.matches || !adding || view === "month" || !o.time || picked || held === key) return openEditor(o.task.id, o);
  held = key;
  renderCalendar();
}

// A finger held on a card and lifted sends no click, and on a card that can be dragged it starts a drag instead. So on a
// narrow screen, while adding tasks, a card on a touch screen is not draggable, and a long press on it is taken as a tap.
const LONG_PRESS = 500; // ms; a shorter press is left to send its click
function longPress(node, o) {
  if (!narrow.matches || !adding || view === "month" || !matchMedia("(pointer: coarse)").matches) return;
  node.querySelector(".open").draggable = false;
  node.classList.add("pressable");
  node.oncontextmenu = event => event.preventDefault();
  let from = null;
  node.ontouchstart = event => {
    const [finger] = event.touches;
    // The Done switch and the bars that resize the card have their own doings.
    from = event.touches.length > 1 || event.target.closest(".switch, .handle, .pending-capsule")
      ? null : { x: finger.clientX, y: finger.clientY, at: event.timeStamp };
  };
  node.ontouchmove = event => {
    const [finger] = event.touches;
    if (from && Math.hypot(finger.clientX - from.x, finger.clientY - from.y) > 10) from = null;
  };
  node.ontouchcancel = () => { from = null; };
  node.ontouchend = event => {
    if (!from || event.timeStamp - from.at < LONG_PRESS) return;
    from = null;
    event.preventDefault(); // so that no click follows
    tapCard(o);
  };
}

// The grip beside a held card. It is dragged as far as the card is to go: across, to another day, and up or down.
function grip(card, o) {
  const node = element("div", { className: "card-grip", title: "Drag to move", ariaHidden: "true" });
  node.style.top = card.style.top;
  node.style.height = card.style.height;
  node.style.left = `calc(${card.style.left} - 28px)`;
  node.onpointerdown = down => {
    if (down.button !== 0) return;
    down.preventDefault();
    node.setPointerCapture(down.pointerId);
    resizing = true; // so that nothing redraws the calendar from under the finger
    const home = node.parentElement;
    const minutesAt = (column, y) => Number(column.dataset.from) + (y - column.getBoundingClientRect().top) / HOUR * 60;
    const grab = minutesAt(home, down.clientY) - minutesOf(o.time);
    // The finger is beside the card, so the day is the one the card's own left edge is carried over.
    const beside = card.getBoundingClientRect().left + 4 - down.clientX;
    const when = element("div", { className: "drag-time", ariaHidden: "true" });
    let at = down, spot = null, moved = false;
    const show = () => {
      const x = at.clientX + beside;
      const column = [...$("grid").querySelectorAll(".col.times")].find(c => { const r = c.getBoundingClientRect(); return x >= r.left && x < r.right; });
      if (!column) return;
      const first = Number(column.dataset.from), last = first + column.offsetHeight / HOUR * 60;
      const start = Math.max(first, Math.min(Math.floor(last / 15) * 15 - 15, Math.round((minutesAt(column, at.clientY) - grab) / 15) * 15));
      spot = { date: column.dataset.key, time: timeOf(start) };
      // The card and its grip go along, snapped to where they would land. They are only shifted, not taken out of their
      // column, which would lose the finger's hold on the grip.
      const shift = `translate(${column.offsetLeft - home.offsetLeft}px, ${(start - first) / 60 * HOUR - card.offsetTop}px)`;
      card.style.transform = node.style.transform = shift;
      card.classList.add("moving");
      when.textContent = spot.time;
      if (!when.isConnected) card.append(when);
    };
    const drag = edgeScroller(down, show);
    node.onpointermove = move => {
      at = move;
      moved ||= Math.hypot(move.clientX - down.clientX, move.clientY - down.clientY) > 6;
      if (moved) {
        if (!stripFor) showStrip(o);
        drag.move(move);
        // Over the strip, the card waits where it last was.
        if (!stripFor || !overStrip(move)) show();
      }
    };
    node.onpointerup = node.onpointercancel = end => {
      node.onpointermove = node.onpointerup = node.onpointercancel = null;
      drag.stop();
      resizing = false;
      const toStrip = end.type !== "pointercancel" && moved && stripFor && overStrip(end);
      hideStrip();
      if (toStrip) {
        held = null;
        return moveOn(o);
      }
      // Not moved after all: the card goes back.
      if (end.type === "pointercancel" || !moved || !spot || (spot.date === o.date && spot.time === o.time)) return renderCalendar();
      held = null;
      picked = { id: o.task.id, move: moveOf(o) };
      place(spot.date, spot.time);
    };
  };
  return node;
}

function chip(o) {
  const { task } = o;
  const open = draggable(button("", () => tapCard(o), { className: "open" }),
    task.id, moveOf(o));
  // Not at once, as for the events letting a drag through: a change to the page may cancel a drag just begun.
  open.addEventListener("dragstart", () => setTimeout(() => picked && showStrip(o)));
  open.append(element("span", { textContent: `${o.done ? "✓ " : ""}${task.repeat === "once" ? "" : "↻ "}${shortName(task)}` }));
  open.title = `${task.title}${o.time ? ` at ${o.time}, ${o.length} minutes` : ""}`;
  const node = element("div", { className: `chip${o.done ? " done" : ""}` }, open);
  node.dataset.key = chipKey(o);
  // A switch for Done, saved as soon as it is changed: the block's border flashes green once the server has it, red if it couldn't.
  if (!kindOf(task)) {
    const key = chipKey(o);
    const done = element("input", { type: "checkbox", role: "switch", checked: o.done, ariaLabel: `Done: ${shortName(task)}`, title: o.done ? "Done" : "Mark done" });
    done.onchange = async () => {
      const value = done.checked;
      await replace(withDone(task, o.place.id, o.orig, value), `${shortName(task)} marked ${value ? "done" : "not done"}`);
      // The calendar was drawn afresh, so the block is found again.
      const block = $("grid").querySelector(`.chip[data-key="${key}"]`);
      if (!block) return;
      block.classList.remove("flash-saved", "flash-failed");
      void block.offsetWidth; // so that the flash starts over
      block.classList.add(document.getElementById("store-warning") ? "flash-failed" : "flash-saved");
    };
    done.onclick = event => event.stopPropagation();
    node.append(element("label", { className: "switch chip-done" }, done));
  }
  if (pending && pending.id === task.id && pending.placeId === o.place.id && pending.date === o.date) {
    node.classList.add("pending-card");
    node.append(pendingNode());
  }
  // Anywhere on the card is the card, never the time underneath it.
  node.onclick = event => {
    if (event.target !== node) return;
    tapCard(o);
  };
  longPress(node, o);
  return node;
}

// A bar along the top or bottom of a block, dragged to change when it starts or ends.
function handle(node, o, edge, from) {
  const bar = element("div", { className: `handle ${edge}`, title: edge === "top" ? "Drag to change the start" : "Drag to change the end" });
  bar.onpointerdown = event => {
    event.preventDefault();
    bar.setPointerCapture(event.pointerId);
    resizing = true;
    const column = node.parentElement;
    const start = minutesOf(o.time);
    let result = { start, length: o.length };
    let at = event;
    const show = () => {
      const minutes = from + (at.clientY - column.getBoundingClientRect().top) / HOUR * 60;
      result = resize(start, o.length, edge, minutes);
      node.style.top = `${(result.start - from) / 60 * HOUR}px`;
      node.style.height = `${result.length / 60 * HOUR - 1}px`;
    };
    const drag = edgeScroller(event, show);
    bar.onpointermove = move => {
      at = move;
      drag.move(move);
      show();
    };
    bar.onpointerup = bar.onpointercancel = end => {
      bar.onpointermove = bar.onpointerup = bar.onpointercancel = null;
      drag.stop();
      resizing = false;
      if (end.type === "pointercancel") return render();
      if (result.start === start && result.length === o.length) {
        render();
        // A press on the bar without a drag is a click on the card.
        return tapCard(o);
      }
      const { task } = o;
      const time = timeOf(result.start);
      const message = `${shortName(task)}: ${time}, ${result.length} minutes`;
      if (task.repeat === "once") replace(changePlace(task.places.length === 1 ? { ...task, length: result.length } : task, o.place.id, p => ({ ...p, time, length: result.length })), message);
      else replace(moveOne(task, o.place.id, o.orig, o.date, time, result.length), `${message} (this one)`);
    };
  };
  return bar;
}

// Things that overlap sit side by side: returns each with its lane and lane count.
function lanes(list) {
  const placed = [];
  let cluster = [], ends = [], until = 0;
  const close = () => { cluster.forEach(c => c.of = ends.length); cluster = []; ends = []; };
  for (const o of list) {
    const start = minutesOf(o.time), end = start + o.length;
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

// The hours the Goals page gives to active goals: a backdrop only, which clicks
// and drops pass through. Past days have none.
const activeGoals = (key = todayKey()) => goalsOn(key).filter(g => !g.met && !g.inactive);

// ---- What was actually done ----
// Painting what was done, over the hours the Goals page intended, in half hours. It is kept for
// each week in the "actuals" document (actual-core.js), with the week's wake and bed times.
let painting = false; // Whether the pointer paints actual hours.
let adding = true; // Whether tasks are being added to the calendar. The usual mode; adding, painting, allocating and planning take turns, and one is always on.
let planning = null; // "brainstorm" (making goals) or "prioritize" (choosing the week's), shown in place of the calendar (modes.js).
let allocating = false; // Whether the calendar shows this week and next week of the goals calendar, to paint roughly (allocate.js).
let brush = null; // The goal painted with.
let tapExplained = false; // Whether what a tap on a goal does has been said since Prioritize goals was turned to.
let othersOpen = false; // Whether the section of goals that are not priorities is open, in Fine-tune goals.
let tool = "goal"; // "goal" paints the brush, "erase" is the eraser, which leaves time not spent on a goal.
let modeSince = 0; // When Rough-schedule goals or Fine-tune goals was last switched to: Undo goes back no further.
let draftActuals = null; // The actuals as a stroke of paint leaves them, before it is saved.
const actualsNow = () => draftActuals || store.get(ACTUAL_KEY) || {};
const allGoals = () => store.get("goals") || [];
// The goals with the hours of the week a day is in: this week's, or next week's own calendar.
const goalsOn = key => goalsFor(allGoals(), store.get(NEXT_KEY), key, todayKey());

// A week's intended calendar, and the actual one painted over it.
const intendedWeek = week => intendedNow(store.get("goal-history"), goalsOn(week), week, todayKey());
const actualWeek = (key, actuals = actualsNow()) => actualOf(actuals, mondayOf(key), intendedWeek(mondayOf(key)));

// The hours of a day that were done, as goalHours draws them: only where something was painted
// (or the day is shown for painting), since the intended hours of a day gone by are not what was done.
function actualHours(key, sheet = false) {
  const week = mondayOf(key);
  if (!painting && !sheet && !actualsNow()[week]) return [];
  const { slots, goals } = actualWeek(key);
  return slots.filter(([, day]) => day === weekdayOf(key)).map(([id, , start, end]) =>
    ({ goal: { id, name: goals[id]?.name || "Goal", colour: goals[id]?.colour || "#888" }, s: { start, end }, actual: true }));
}

// Whether a day's hours were painted over, so that they differ from the intended ones.
function paintedDay(key) {
  const day = weekdayOf(key), week = mondayOf(key);
  const mine = slots => JSON.stringify(slots.filter(s => s[1] === day));
  const intended = intendedWeek(week).flatMap(g => g.slots.map(([d, start, end]) => [g.id, d, start, end]));
  return mine(actualWeek(key).slots) !== mine(intended);
}

// On a narrow screen a finger that means to scroll can paint instead. So the first touch where it would paint, after
// switching to a painting mode, paints nothing: a dialog says what it would paint, and to scroll with the grips. True
// if "event" is that touch.
let touchWarned = false;
function warnedOfPaint(event) {
  if (touchWarned || event.pointerType !== "touch" || !narrow.matches) return false;
  // Shown once the finger is lifted, and the click that would follow is stopped, so that the same tap presses nothing in
  // the dialog or on the calendar.
  const lifted = end => {
    for (const type of ["touchend", "touchcancel"]) event.target.removeEventListener(type, lifted);
    if (end.cancelable) end.preventDefault();
    const goal = allGoals().find(g => g.id === paintingWith());
    touchWarned = true;
    $("paint-warning-title").textContent = goal ? "Touching here paints" : "Touching here erases";
    $("paint-warning-what").textContent = goal
      ? `Touching or sweeping over this part of the calendar will ${timing ? "enter time spent on" : "paint"}:`
      : `Touching or sweeping over this part of the calendar will ${timing ? "take time off the timesheet" : "erase what is painted there"}.`;
    $("paint-warning-goal").hidden = !goal;
    if (goal) {
      $("paint-warning-goal").firstElementChild.textContent = goal.name;
      $("paint-warning-goal").style.setProperty("--c", goal.colour);
    }
    $("paint-warning").showModal();
  };
  for (const type of ["touchend", "touchcancel"]) event.target.addEventListener(type, lifted);
  return true;
}

// A stroke of paint: sweeping over the columns of the calendar paints half hours with the brush,
// or erases them; shown as it goes, and saved (as one step to undo) when the pointer is let go.
function startPainting(event) {
  if (event.button !== 0 || (tool === "goal" && !brush) || warnedOfPaint(event)) return;
  event.preventDefault();
  const base = store.get(ACTUAL_KEY) || {};
  const changes = new Map(); // week -> [[goalId or null, day, start, end]]
  let last = "";
  const stroke = e => {
    const column = document.elementFromPoint(e.clientX, e.clientY)?.closest(".col.times");
    if (!column?.dataset.key) return;
    const key = column.dataset.key, at = Number(column.dataset.from) + (e.clientY - column.getBoundingClientRect().top) / HOUR * 60;
    const start = Math.max(0, Math.min(1440 - ACTUAL_CELL, Math.floor(at / ACTUAL_CELL) * ACTUAL_CELL));
    if (`${key} ${start}` === last) return;
    last = `${key} ${start}`;
    const week = mondayOf(key);
    changes.set(week, [...(changes.get(week) || []), [tool === "erase" ? null : brush, weekdayOf(key), start, start + ACTUAL_CELL]]);
    draftActuals = painted(base, changes);
    renderCalendar();
  };
  stroke(event);
  follow(stroke, ok => {
    const next = ok ? painted(base, changes) : base;
    draftActuals = null;
    if (ok && next !== base) {
      store.set(ACTUAL_KEY, next);
      // Saved first, so that the week is kept as it was painted, without the hours the goal gets back.
      activate([...changes.values()].flat().map(([id]) => id));
    }
    render();
  });
}

// The actuals with a stroke's changes made, a step per week.
function painted(base, changes) {
  const names = Object.fromEntries(allGoals().map(g => [g.id, { name: g.name, colour: g.colour }]));
  const now = Date.now();
  let actuals = base;
  for (const [week, list] of changes) {
    actuals = paintWeek(actuals, week, intendedWeek(week), list, names, lifeOf(store.get("routine"), store.get("shifts"), week), now);
  }
  return actuals;
}

// An inactive goal that is given time becomes active, as it does when painted on the Goals page: it
// gets back those of its hours that no other goal has since taken. So does a completed goal that is made active again.
function activate(ids) {
  const before = allGoals(), today = todayKey();
  const woken = before.filter(g => (g.inactive || g.met) && ids.includes(g.id)).map(g => g.id);
  if (!woken.length) return;
  let goals = before;
  for (const id of woken) goals = goals.map(g => g.id === id ? track(reopened(goals, g), today) : g);
  // Next week's own calendar, if it has one, gives the goal back only what is free there.
  const next = store.get(NEXT_KEY);
  if (hasNextWeek(next)) {
    let coming = withNextWeek(before, next);
    for (const id of woken) coming = coming.map(g => g.id === id ? reopened(coming, g) : g);
    store.set(NEXT_KEY, { ...next, slots: { ...next.slots, ...Object.fromEntries(coming.filter(g => woken.includes(g.id)).map(g => [g.id, g.slots])) } });
  }
  sendEvents(stateChanges(before, goals));
  store.set(HISTORY_KEY, advance(store.get(HISTORY_KEY), goals, new Date()));
  // The extension is told, since it enforces any limits on a goal's hours.
  store.set("goals", goals).then(() => window.postMessage({ from: "minclutter-page", type: "goals" }, location.origin));
}

// The week in view with the newest stroke of paint, if that was made since the mode was switched to; else null.
function undoableWeek() {
  const actuals = store.get(ACTUAL_KEY) || {};
  const week = lastPainted(actuals, viewWeeks());
  return week && actuals[week].undo.at(-1).at >= modeSince ? week : null;
}

// Takes that stroke back.
function undoPainting() {
  const week = undoableWeek();
  if (week) store.set(ACTUAL_KEY, undoWeek(store.get(ACTUAL_KEY), week));
  flashed = "actual-undo";
  render();
}

// The weeks the calendar shows.
function viewWeeks() {
  const days = view === "week" ? [0, 1, 2, 3, 4, 5, 6].map(i => addDays(weekStart(cursor), i)) : [cursor];
  return [...new Set(days.map(mondayOf))];
}

// Follows the pointer for a stroke until it is let go (done(false) if cancelled).
function follow(move, done) {
  let drag = null, at = null;
  const moving = event => {
    at = event;
    // The first movement is as good as the press for where it began.
    drag ||= edgeScroller(event, () => move(at));
    drag.move(event);
    move(event);
  };
  const end = event => {
    drag?.stop();
    removeEventListener("pointermove", moving);
    removeEventListener("pointerup", end);
    removeEventListener("pointercancel", end);
    done(event.type === "pointerup");
  };
  addEventListener("pointermove", moving);
  addEventListener("pointerup", end);
  addEventListener("pointercancel", end);
}

// The tabs that were in front on a day, from the browser extension (the site keeps none of this):
// { key, spans: [{ url, start, end }], tracking }. Asked for when painting a day, to help
// work out which goal each stretch of time went to.
let tabsOn = null;
function askTabs(key) {
  if (tabsOn?.key === key || tabsOn?.asking === key) return;
  tabsOn = { ...tabsOn, asking: key };
  const day = dateOf(key);
  const start = new Date(day.getFullYear(), day.getMonth(), day.getDate()).getTime();
  window.postMessage({ from: "minclutter-page", type: "tabs", start, end: start + 86400000 }, location.origin);
}
addEventListener("message", event => {
  const reply = event.data?.tabSpans;
  if (event.source !== window || event.origin !== location.origin || event.data?.from !== "minclutter-extension" || !reply) return;
  const day = new Date(Number(reply.start));
  tabsOn = { key: keyOf(day), spans: reply.spans, tracking: reply.tracking };
  renderActualBar();
});

// The spans as lines: "09:05 to 09:40  github.com/org/repo".
function tabLines(spans) {
  const clock = ms => timeOf(new Date(ms).getHours() * 60 + new Date(ms).getMinutes());
  return spans.filter(s => s.end - s.start >= 60000).map(s => {
    let shown = s.url;
    try { const u = new URL(s.url); shown = `${u.hostname.replace(/^www\./, "")}${u.pathname === "/" ? "" : u.pathname}${u.search}`; } catch {}
    return element("li", {}, element("span", { textContent: `${clock(s.start)} to ${clock(s.end)} ` }), element("a", { href: s.url, textContent: shown.length > 70 ? `${shown.slice(0, 70)}…` : shown, target: "_blank", rel: "noopener noreferrer" }));
  });
}

// The button just clicked (Undo), which flashes green when the bar is redrawn, to show that the click worked.
let flashed = null;

// The bar above the calendar: turning painting on, beside it the eraser and Undo, and below them the goals to paint with.
function renderActualBar() {
  const bar = $("actual-bar");
  // The month has no hours to paint, so painting is off there, and adding tasks is on in its place.
  if (view === "month" && (painting || timing)) { painting = timing = false; adding = true; followMode(false); }
  bar.hidden = false;
  // Six modes, one always selected: making goals, choosing the week's priorities, roughly painting the goals calendar, painting
  // actual hours, adding tasks to the calendar, or entering timesheets (timesheet.js).
  const early = [["Create goals", "brainstorm", "Create goals"], ["Prioritize goals", "prioritize", "Choose the goals that matter most this week"]]
    .map(([name, mode, title]) => {
      const b = button(name, () => setMode(mode), { className: planning === mode ? "primary" : "", title });
      b.setAttribute("aria-pressed", planning === mode);
      return b;
    });
  const rough = button("Rough-schedule goals", () => setMode("allocate"), { className: allocating ? "paints primary" : "paints",
    title: "Paint at least 3 goals into the calendar for the coming week" });
  rough.setAttribute("aria-pressed", allocating);
  // The month has no hours to paint, so painting from there opens the Week view (on a narrow screen, the Day view) first.
  const paint = button("Fine-tune goals", () => { if (view === "month") openView(defaultView()); setMode("paint"); },
    { className: painting ? "paints primary" : "paints", title: view === "month" ? `Opens the ${VIEWS[defaultView()]} view, where what you did is painted` : "" });
  paint.setAttribute("aria-pressed", painting);
  const add = addTasksButton();
  tsOpen = timesheetUsable();
  const sheet = button("Timesheet", () => { if (view === "month") openView(defaultView()); setMode("timesheet"); },
    { className: timing ? "paints primary" : "paints", disabled: !tsOpen && !timing,
      title: tsOpen ? "Enter the time you actually spent on goals that keep a timesheet" : "No active goal keeps a timesheet, and this view has no timesheet hours or entries" });
  sheet.setAttribute("aria-pressed", timing);
  const parts = [element("div", { className: "mode-switch", role: "group", ariaLabel: "Mode" }, ...early, rough, paint, add, sheet)];
  if (allocating) parts.push(...roughTools());
  else if (timing) parts.push(...timesheetTools());
  else if (painting) {
    // Every goal not completed can be painted with; painting with an inactive one makes it active.
    const paintable = inGoalOrder(allGoals().filter(g => !g.met));
    // The priorities of the week in view are at hand; a section has to be opened to paint with any other goal.
    const ids = prioritiesOf(store.get(PRIORITY_KEY), mondayOf(cursor));
    const chosen = paintable.filter(g => ids.includes(g.id)), others = paintable.filter(g => !ids.includes(g.id));
    if (!(othersOpen ? paintable : chosen).some(g => g.id === brush)) brush = (chosen.find(g => !g.inactive) ?? chosen[0])?.id ?? null;
    const risks = goalRisks();
    const swatch = g => {
      const risky = risks.get(g.id)?.status === "risk";
      const b = button(risky ? `⚠ ${g.name}` : g.name, () => { brush = g.id; tool = "goal"; render(); }, { className: `swatch${g.inactive ? " inactive" : ""}${risky ? " risky" : ""}`,
        title: g.inactive ? `Paint with ${g.name} (not active: painting makes it active)` : `Paint with ${g.name}` });
      if (risky) b.title += `. At risk of missing its deadline: ${risks.get(g.id).reasons.join(" ")}`;
      b.style.setProperty("--c", g.colour);
      b.classList.toggle("viewable", viewableToday(g));
      if (viewableToday(g)) b.title += " (its content is viewable today)";
      b.setAttribute("aria-pressed", tool === "goal" && g.id === brush);
      return b;
    };
    const rest = others.length ? [element("details", { className: "other-goals", open: othersOpen },
      element("summary", { textContent: `Other goals (${others.length})` }), element("div", {}, ...others.map(swatch)))] : [];
    // Closing the section puts down a goal painted with from it.
    if (rest.length) rest[0].ontoggle = () => {
      othersOpen = rest[0].open;
      if (!othersOpen && others.some(g => g.id === brush)) render();
    };
    // The brush takes up the goal again after the eraser; with no goal chosen, it opens the others to choose from.
    const finely = button("Paint goals finely", () => { tool = "goal"; if (!brush) othersOpen = true; render(); },
      { className: "paint-glow paints", title: "Paint goals into the calendar, half an hour at a time" });
    finely.setAttribute("aria-pressed", tool === "goal");
    const eraser = button("Eraser", () => { tool = "erase"; render(); }, { className: "tool erases", title: "No goal: time not spent on a goal" });
    eraser.setAttribute("aria-pressed", tool === "erase");
    const undo = button("Undo", undoPainting, { title: "Take back the last stroke of paint", disabled: !undoableWeek() });
    undo.id = "actual-undo";
    undo.className = "tool undoes";
    if (undo.id === flashed) undo.classList.add("flash");
    flashed = null;
    // On a single day, the tabs that were open, if the browser extension has them.
    const tabs = [];
    if (view === "day") {
      askTabs(cursor);
      if (tabsOn?.key === cursor && tabsOn.tracking !== false) {
        const lines = tabLines(tabsOn.spans);
        tabs.push(element("details", { className: "tab-times" }, element("summary", { textContent: `Tabs that were open (${lines.length})` }),
          lines.length ? element("ul", { className: "items" }, ...lines) : element("p", { className: "muted", textContent: "None recorded on this day." })));
      }
    }
    // The empty divs put the tools on a line under the modes, and the goals on the next one.
    parts.push(element("div", { className: "break" }), finely, eraser, undo, element("div", { className: "break" }), ...chosen.map(swatch), ...rest,
      element("p", { className: "muted", textContent: "Select a goal and sweep over the calendar to paint what you actually did, half an hour at a time." }), ...tabs);
  }
  bar.replaceChildren(...parts);
}

function showsDone(key) {
  const kept = actualsNow()[mondayOf(key)];
  return painting || !!(kept && (key <= todayKey() || paintedDay(key)));
}

// The goals' areas on a day, between two times, each with the lane it takes beside those sharing its hours. "sheet" is for
// Timesheet mode, which also shows the hours of days gone by that were never painted: what was planned for them.
function goalAreas(key, from, to, sheet = timing) {
  // Painted hours are what was done: shown for today and days gone by in a painted week, for a later
  // day that was painted over, and wherever painting is on. Otherwise the hours the Goals page intends.
  const past = key < todayKey(), done = showsDone(key);
  if (past && !done && !sheet) return [];
  const planned = past && !done;
  const hours = (done || planned ? actualHours(key, sheet).map(h => planned ? { ...h, actual: false } : h) : activeGoals(key).flatMap(goal => goal.slots
    .filter(s => s.day === weekdayOf(key)).map(s => ({ goal, s }))))
    .filter(h => h.s.start < to && h.s.end > from)
    .map(h => ({ ...h, time: timeOf(h.s.start), length: h.s.end - h.s.start }))
    .sort((a, b) => a.s.start - b.s.start || b.s.end - a.s.end);
  // A goal and its sub-goal may share hours, so those sit side by side.
  return lanes(hours);
}

// The goal whose area holds a time of day, which a task created there is for. Where goals share the time, "across" (0 to 1,
// from the left of the day's column) says which was clicked; without it, the first.
function goalAt(key, time, from = 0, to = 1440, across = 0) {
  if (!time) return undefined;
  const at = minutesOf(time);
  const held = goalAreas(key, from, to).filter(({ o }) => o.s.start <= at && at < o.s.end);
  const hit = held.find(({ lane, of }) => across < (lane + 1) / of) || held.at(-1);
  return allGoals().some(g => g.id === hit?.o.goal.id) ? hit.o.goal.id : undefined;
}

function goalHours(key, from, to) {
  return goalAreas(key, from, to).map(({ o, lane, of }) => {
    const { goal, s } = o;
    const top = Math.max(s.start, from), bottom = Math.min(s.end, to);
    const keeps = allGoals().find(g => g.id === goal.id)?.timesheet; // marked with a clock (style.css)
    const node = element("div", { className: `goal-hours${o.actual ? " actual" : ""}${keeps ? " keeps-time" : ""}`,
      title: `${goal.name}${o.actual ? " (done)" : ""}${keeps ? ", keeps a timesheet" : ""}` }, element("span", { textContent: goal.name }));
    node.style.cssText = `top:${(top - from) / 60 * HOUR}px;height:${(bottom - top) / 60 * HOUR - 1}px`;
    node.style.setProperty("--c", goal.colour);
    if (of > 1) Object.assign(node.style, { left: `${lane / of * 100}%`, right: "auto", width: `${100 / of}%` });
    return node;
  });
}

// A card on the hours of a goal it is not for is pointed out above the calendar, one at a time, while adding tasks: the task
// can take that goal or, if it has one of its own, the hours that day can be painted with it, as in Fine-tune
// goals. Once dismissed it stays so, kept with the account, unless the card or either goal changes.
function goalMisfits() {
  const size = SPANS[view], goals = allGoals(), found = [];
  const kin = (a, b) => a === b || related(goals, a, b);
  for (const column of $("grid").querySelectorAll(".col.times")) {
    const key = column.dataset.key, areas = goalAreas(key, 0, 1440).map(({ o }) => ({ id: o.goal.id, ...o.s }))
      .filter(a => goals.some(g => g.id === a.id));
    for (const o of dayPlan(shownTasks(), key)) {
      if (!o.time || kindOf(o.task) || o.task.suggestion === PLAN_KEY) continue;
      const start = minutesOf(o.time), end = Math.min(1440, start + o.length);
      if (size && (start >= from + size || end <= from)) continue;
      const mine = goals.find(g => g.id === o.task.goal);
      const under = goals.find(g => g.id === goalUnder(mine?.id, areas, start, end, kin));
      if (under) found.push({ o, key, start, end, mine, under, id: [o.task.id, key, o.time, o.length, mine?.id || "", under.id].join("|") });
    }
  }
  const dismissed = store.get("prefs")?.goalFits || {};
  return found.filter(f => !dismissed[f.id]).sort((a, b) => a.key.localeCompare(b.key) || a.start - b.start);
}

function renderGoalFit() {
  const bar = $("goal-fit");
  // While the week has no priorities or no time for them, that is what is asked for above, and this waits.
  const unplanned = typeof weekPlanNow === "function" && ["goals", "priorities", "hours"].includes(weekPlanNow().step);
  const found = adding && view !== "month" && !picked && !unplanned ? goalMisfits() : [];
  bar.hidden = !found.length;
  if (!found.length) {
    bar.dataset.shown = "";
    return bar.replaceChildren();
  }
  const { o, key, start, end, mine, under, id } = found[0], { task } = o;
  // Any other goal not completed can be chosen too, in the standard order.
  const repeats = task.repeat !== "once" ? "For every repeat of the task" : "";
  const others = inGoalOrder(allGoals().filter(g => !g.met && g.id !== under.id && g.id !== mine?.id));
  // While a goal is being chosen, the bar is left alone, as drawing it again would shut the list.
  const shown = JSON.stringify([id, found.length, task.title, under.name, mine?.name, others.map(g => [g.id, g.name])]);
  if (bar.dataset.shown === shown && bar.contains(document.activeElement)) return;
  bar.dataset.shown = shown;
  const associate = goal => replace({ ...task, goal: goal.id }, `${shortName(task)} is now for ${goal.name}`);
  const picker = element("select", { ariaLabel: `Associate another goal with ${shortName(task)}`, title: repeats },
    element("option", { value: "", textContent: "Choose another goal…" }),
    ...others.map(g => element("option", { value: g.id, textContent: g.name })));
  picker.onchange = () => {
    const goal = others.find(g => g.id === picker.value);
    picker.blur(); // so that the bar is drawn afresh
    if (goal) associate(goal);
  };
  const more = found.length > 1 ? ` (${found.length - 1} more)` : "";
  bar.replaceChildren(
    element("span", { textContent: `The task “${shortName(task)}” on ${format(key, { weekday: "short", day: "numeric", month: "short" })} at ${o.time} ` +
      `${mine ? `is associated with the goal “${mine.name}”` : "is not associated with any goals"}, but is over the goal “${under.name}.”${more}` }),
    element("span", { className: "actions" },
      button(`Associate goal “${under.name}”`, () => associate(under), { title: repeats }),
      ...(others.length ? [picker] : []),
      // A task with no goal is only ever asked to take one: the goal underneath is not to be cleared for it.
      ...(mine ? [button(`Change the underlying goal to “${mine.name}”`, () => repaint(key, start, end, mine.id),
        { title: "Changes the calendar for this day only, to the half hour" })] : []),
      button("✕", () => dismissMisfit(id), { ariaLabel: "Dismiss this suggestion", title: "Dismiss" })));
}

// Gives the half hours a card touches to a goal, as a stroke of paint would.
function repaint(key, start, end, goalId) {
  const change = [goalId, weekdayOf(key), Math.floor(start / ACTUAL_CELL) * ACTUAL_CELL, Math.ceil(end / ACTUAL_CELL) * ACTUAL_CELL];
  const base = store.get(ACTUAL_KEY) || {};
  const next = painted(base, new Map([[mondayOf(key), [change]]]));
  if (next !== base) {
    store.set(ACTUAL_KEY, next);
    activate([goalId]);
  }
  render();
}

function dismissMisfit(id) {
  const prefs = store.get("prefs") || {}, oldest = addDays(todayKey(), -30);
  // Those of days long gone are not kept.
  const kept = Object.fromEntries(Object.entries(prefs.goalFits || {}).filter(([, day]) => day >= oldest));
  store.set("prefs", { ...prefs, goalFits: { ...kept, [id]: id.split("|")[1] } });
  renderCalendar();
}

// The time a goal's hours need for travel before and after, hatched beside them.
function travelHours(key, from, to) {
  if (key < todayKey()) return [];
  // Where the day was painted over, travel follows the painted hours, using each goal's own travel times.
  let goals = activeGoals(key);
  if (showsDone(key)) {
    const day = weekdayOf(key), { slots } = actualWeek(key), byId = new Map(allGoals().map(g => [g.id, g]));
    goals = [...new Set(slots.filter(s => s[1] === day).map(s => s[0]))].flatMap(id => {
      const goal = byId.get(id);
      return goal ? [{ ...goal, slots: slots.filter(s => s[0] === id).map(([, d, start, end]) => ({ day: d, start, end })) }] : [];
    });
  }
  return travelBands(goals, weekdayOf(key)).filter(t => t.start < to && t.end > from).map(t => {
    const top = Math.max(t.start, from), bottom = Math.min(t.end, to);
    const node = element("div", { className: "travel-hours", title: t.label }, element("span", { textContent: t.label }));
    node.style.cssText = `top:${(top - from) / 60 * HOUR}px;height:${(bottom - top) / 60 * HOUR - 1}px`;
    node.style.setProperty("--c", t.goal.colour);
    return node;
  });
}

// The time spent waking and getting ready, shaded differently from travel.
function routineHours(key, from, to) {
  if (key < todayKey()) return [];
  const band = routineBand(store.get("routine"), weekdayOf(key), shiftOf(store.get("shifts"), key));
  if (!band || band.start >= to || band.end <= from) return [];
  const top = Math.max(band.start, from), bottom = Math.min(band.end, to);
  const node = element("div", { className: "routine-hours", title: band.label }, element("span", { textContent: band.label }));
  node.style.cssText = `top:${(top - from) / 60 * HOUR}px;height:${(bottom - top) / 60 * HOUR - 1}px`;
  return [node];
}

// Lines across the day at the wake-up and bed times. The wake and bed lines of today and later days can be grabbed and moved.
function lifeLines(key, from, to) {
  return routineLines(store.get("routine"), weekdayOf(key), (store.get("shifts") || {})[key]).filter(l => l.at >= from && l.at <= to).map(l => {
    const node = element("div", { className: `life-line ${l.kind}`, title: l.label }, element("span", { textContent: l.label }));
    node.style.top = `${(l.at - from) / 60 * HOUR}px`;
    if ((l.kind === "wake" || l.kind === "bed") && key >= todayKey()) grabLine(node, l, key, from);
    return node;
  });
}

// Dragging a wake or bed line moves it for that day alone (the "moved" times of the day's record in "shifts"); the routine
// is left as it is. It cannot go into the past, the wake-up cannot pass the bed time, and the bed time stays in the day.
function grabLine(node, line, key, from) {
  const word = line.kind === "wake" ? "Wake" : "Bed";
  const kind = line.kind === "wake" ? "wake" : "sleep";
  node.classList.add("grab");
  node.title = `${line.label}: drag to move it for this day only`;
  node.onpointerdown = event => {
    event.preventDefault();
    node.setPointerCapture(event.pointerId);
    resizing = true;
    const column = node.parentElement;
    const record = (store.get("shifts") || {})[key] || {};
    const deferred = shiftOf({ day: record }, "day")[kind];
    const lines = routineLines(store.get("routine"), weekdayOf(key), record);
    const bed = lines.find(l => l.kind === "bed")?.at ?? 24 * 60;
    const soonest = Math.max(deferred, key === todayKey() ? Math.ceil(minutesNow() / 15) * 15 : 0);
    const latest = line.kind === "wake" ? Math.max(soonest, bed - 15) : 24 * 60 - 15;
    let at = line.at;
    let pointer = event;
    const show = () => {
      const minutes = from + (pointer.clientY - column.getBoundingClientRect().top) / HOUR * 60;
      at = Math.max(soonest, Math.min(latest, Math.round(minutes / 15) * 15));
      node.style.top = `${(at - from) / 60 * HOUR}px`;
      node.firstChild.textContent = `${word} ${timeOf(at)}`;
    };
    const drag = edgeScroller(event, show);
    node.onpointermove = move => {
      pointer = move;
      drag.move(move);
      show();
    };
    node.onpointerup = node.onpointercancel = end => {
      node.onpointermove = node.onpointerup = node.onpointercancel = null;
      drag.stop();
      resizing = false;
      if (end.type === "pointercancel" || at === line.at) return render();
      // The deferrals of the day count from the time moved to.
      const shifts = store.get("shifts") || {};
      store.set("shifts", { ...shifts, [key]: { ...record, moved: { ...record.moved, [kind]: timeOf(at - deferred) } } });
      render();
    };
  };
}

// The quarter hour a drop lands on, for the pointer at some minute of the day: that of the pointer itself, or when a card
// on the calendar is being moved, that of the card's top, which is where the pointer was on the card above it.
function landing(pointer) {
  const grab = picked?.move ? picked.grab : undefined;
  return grab === undefined ? Math.floor(pointer / 15) * 15 : Math.round((pointer - grab) / 15) * 15;
}

// The minutes the event being placed will take up: those it has now if it is being moved, else those it is given.
function placingLength() {
  const task = picked && find(picked.id);
  if (!task) return NEW_LENGTH;
  const place = picked.move && task.places.find(p => p.id === picked.move.placeId);
  return place ? (place.moved[picked.move.orig]?.length ?? place.length) : slotLength(task);
}

// A box under the pointer as big as the event will be, snapped to the quarter hour that a click or a drop would pick.
function previewIn(column, from, to) {
  const box = element("div", { className: "drop-preview", ariaHidden: "true" }, element("small"));
  const hide = () => box.remove();
  const show = event => {
    if (painting || timing || resizing || event.target.closest?.(".handle")) return hide();
    const down = (event.clientY - column.getBoundingClientRect().top) / HOUR * 60;
    const start = Math.max(from, Math.min(to - 15, landing(from + Math.max(0, down))));
    const length = Math.min(placingLength(), to - start);
    box.style.top = `${(start - from) / 60 * HOUR}px`;
    box.style.height = `${length / 60 * HOUR - 1}px`;
    box.firstChild.textContent = `${timeOf(start)} · ${placingLength()} min`;
    if (!box.isConnected) column.append(box);
  };
  // Over an event, nothing is shown for the slot beneath: the event is there to be grabbed and dragged.
  column.onpointermove = event => { if (event.pointerType === "mouse") event.target.closest?.(".chip") ? hide() : show(event); };
  column.onpointerleave = hide;
  column.addEventListener("dragover", event => { if (picked) show(event); });
  column.addEventListener("dragleave", event => { if (!column.contains(event.relatedTarget)) hide(); });
  column.addEventListener("drop", hide);
}

// The goal being painted with, if one is. roughBrush and roughErasing are allocate.js's, for Rough-schedule goals.
const paintingWith = () => allocating ? !roughErasing && roughBrush : timing ? tsOpen && !tsErasing && !tsSelecting && tsGoal : painting && tool === "goal" && brush;

// That goal is named above the calendar, by the Today button, with the brush.
function showPaintingWith() {
  const goal = !planning && allGoals().find(g => g.id === paintingWith());
  $("painting-with").hidden = !goal;
  if (!goal) return;
  $("painting-with").replaceChildren(element("span", { textContent: goal.name }));
  $("painting-with").title = `Painting with ${goal.name}`;
  $("painting-with").style.setProperty("--c", goal.colour);
}

// While one is, the pointer over the hours is a paintbrush (style.css), and the goal's name is beside a mouse or pen.
const brushTag = element("div", { className: "brush-tag", hidden: true, ariaHidden: "true" });
document.body.append(brushTag);
function moveBrushTag(event) {
  const id = paintingWith();
  const over = id && event.pointerType !== "touch" && document.elementFromPoint(event.clientX, event.clientY);
  const goal = over && over.closest("#grid .col.times") && !over.closest(".chip, .ts-entry") && allGoals().find(g => g.id === id);
  brushTag.hidden = !goal;
  if (!goal) return;
  brushTag.textContent = goal.name;
  brushTag.style.setProperty("--c", goal.colour);
  // Below and to the right of the pointer, or to its left where there is no room.
  const { clientX: x, clientY: y } = event, width = brushTag.offsetWidth;
  brushTag.style.left = `${x + 14 + width > document.documentElement.clientWidth ? x - 14 - width : x + 14}px`;
  brushTag.style.top = `${y + 14}px`;
}
document.addEventListener("pointermove", moveBrushTag);
document.documentElement.addEventListener("pointerleave", () => { brushTag.hidden = true; });

// Dragged to scroll the days sideways, where they don't all fit (scrollgrip.js).
const sideGrip = () => element("div", { className: "side-grip", title: "Drag to see the other days", ariaHidden: "true" });

function timeGrid(keys, from, to) {
  const today = todayKey();
  const head = element("div", { className: "line head" }, element("span", { className: "hours" }));
  const anytime = element("div", { className: "line anytime" }, element("span", { className: "hours", textContent: "Any time" }));
  const hours = element("div", { className: "hours" });
  const body = element("div", { className: "line" }, hours);
  // The day views mark off each three hours: 00–03, 03–06 and so on.
  const endsBlock = m => keys.length === 1 && (m + 60) % 180 === 0;
  for (let m = from; m < to; m += 60) {
    hours.append(element("span", { textContent: timeOf(m), style: `height:${HOUR}px`, className: endsBlock(m) ? "boundary" : "" }));
  }
  for (const key of keys) {
    const plan = dayPlan(shownTasks(), key);
    const isToday = key === today ? " is-today" : "";
    head.append(button(format(key, { weekday: "short", day: "numeric" }), () => show("day", key), { className: "col" + isToday }));

    const top = dropTarget(element("div", { className: "col" + isToday }), key, null);
    top.append(...plan.filter(o => !o.time).map(chip));
    if (timing) for (const node of top.children) node.inert = true;
    top.append(button("", () => choose(key, null), { className: `slot${isSelected(key, null) ? " selected" : ""}`,
      ariaLabel: `Any time on ${format(key, { dateStyle: "full" })}` }));
    anytime.append(top);

    const column = element("div", { className: "col times" + isToday });
    column.dataset.key = key;
    column.dataset.from = from;
    if (painting) column.onpointerdown = startPainting;
    if (timing) column.onpointerdown = startTimesheetStroke;
    for (let m = from; m < to; m += 60) {
      const time = timeOf(m);
      // A click picks the quarter hour under the pointer (a press of Enter, with no pointer, the hour).
      const slot = button("", event => {
        const box = event.currentTarget.getBoundingClientRect(), down = (event.clientY - box.top) / HOUR;
        const clicked = event.detail > 0 ? timeOf(m + Math.max(0, Math.min(3, Math.floor(down * 4))) * 15) : time;
        // In Timesheet mode the pointer paints; a press of Enter opens a new entry from that hour.
        if (timing) return void (event.detail || !tsOpen || openEntry({ date: key, start: m, end: m + 60 }));
        choose(key, clicked, goalAt(key, clicked, from, to, event.detail > 0 ? (event.clientX - box.left) / box.width : 0));
      }, { className: "slot", style: `height:${HOUR}px` });
      slot.ariaLabel = `${format(key, { dateStyle: "full" })} at ${time}`;
      slot.title = time;
      if (endsBlock(m)) slot.classList.add("boundary");
      // An hour picked from a quarter past, half past or a quarter to runs over into the next box.
      const at = selected?.date === key && selected.time ? minutesOf(selected.time) : null;
      if (at !== null && at >= m && at < m + 60) {
        slot.classList.add("selected");
        if (at > m) { slot.classList.add("lower"); slot.style.setProperty("--q", (at - m) / 60); }
      }
      if (at !== null && at > m - 60 && at < m) { slot.classList.add("carry"); slot.style.setProperty("--carry", (at + 60 - m) / 60); }
      // A drop lands on the quarter hour under the pointer. The box shown there is drawn by the column, not the hour.
      column.append(dropTarget(slot, key, event => {
        const pointer = m + (event.clientY - slot.getBoundingClientRect().top) / HOUR * 60;
        return timeOf(Math.max(0, Math.min(24 * 60 - 15, landing(pointer))));
      }));
      slot.ondragleave = () => {};
      slot.ondragover = event => { if (picked) event.preventDefault(); };
    }
    previewIn(column, from, to);
    // Added first, so that events are drawn over them.
    column.append(...routineHours(key, from, to), ...goalHours(key, from, to), ...travelHours(key, from, to), ...lifeLines(key, from, to));
    // Things that began before this window but run into it are drawn clipped.
    const timed = plan.filter(o => o.time && minutesOf(o.time) < to && minutesOf(o.time) + o.length > from);
    for (const { o, start, end, lane, of } of lanes(timed)) {
      const node = chip(o);
      const top = Math.max(start, from), bottom = Math.min(end, to);
      node.style.cssText = `top:${(top - from) / 60 * HOUR}px;height:${(bottom - top) / 60 * HOUR - 1}px;` +
        `left:calc((100% - ${GUTTER}px) * ${lane / of});width:calc((100% - ${GUTTER}px) / ${of})`;
      // A clipped edge isn't the real one, so it has no bar.
      if (start >= from) node.append(handle(node, o, "top", from));
      if (end <= to) node.append(handle(node, o, "bottom", from));
      if (timing) node.inert = true;
      column.append(node);
      if (narrow.matches && adding && held === chipKey(o)) {
        node.classList.add("held"); // with bigger bars to resize it by
        column.append(grip(node, o));
      }
    }
    if (timing) {
      for (const line of column.querySelectorAll(".life-line")) line.inert = true;
      column.append(...timesheetBlocks(key, from, to));
    }
    if (isToday && minutesNow() >= from && minutesNow() < to) {
      column.append(element("div", { className: "now", style: `top:${(minutesNow() - from) / 60 * HOUR}px` }));
    }
    body.append(column);
  }
  const scroller = element("div", { className: "scroll" }, body);
  return element("div", { className: `timegrid days-${keys.length}${painting ? " actual-paint" : ""}${timing ? ` timesheet-paint${tsSelecting ? " selecting" : ""}` : ""}` }, head, anytime, sideGrip(), scroller);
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
    if (isSelected(key, undefined)) cell.classList.add("selected");
    const number = button(String(dateOf(key).getDate()), () => picked ? place(key, undefined) : show("day", key),
      { className: "number", ariaLabel: format(key, { dateStyle: "full" }) });
    cell.append(number, ...dayPlan(shownTasks(), key).map(chip));
    cell.onclick = event => { if (event.target === cell) choose(key, undefined); };
    grid.append(cell);
  }
  return grid;
}

const weekStart = key => addDays(key, -((weekdayOf(key) + 6) % 7)); // Monday.

function show(nextView, key = cursor) {
  cursor = key;
  setView(nextView);
  render();
}

// Takes up a view, and remembers it for the screen's width, without drawing it.
function setView(nextView) {
  if (view !== nextView) {
    const prefs = store.get("prefs");
    store.set("prefs", { ...prefs, views: { ...prefs?.views, [widthName()]: nextView } });
  }
  view = nextView;
}

// Opens a view; a part-day view of today starts at the present time.
function openView(nextView) {
  const size = SPANS[nextView];
  following = cursor === todayKey();
  if (size) from = windowFor(size, following ? minutesNow() : from);
  show(nextView);
}

function step(direction) {
  following = false;
  if (view === "month") cursor = addMonths(cursor, direction);
  else if (view === "week") cursor = addDays(cursor, 7 * direction);
  else if (view === "day") cursor = addDays(cursor, direction);
  else {
    const next = stepWindow(SPANS[view], from, direction);
    from = next.start;
    cursor = addDays(cursor, next.days);
  }
  render();
}

function renderCalendar() {
  renderActualBar();
  $("goal-fit").hidden = true; // until the calendar is drawn, and only while adding tasks
  document.querySelector(".calendar").classList.toggle("allocating", allocating);
  document.querySelector(".calendar").classList.toggle("planning", Boolean(planning));
  // Allocating has the longer views only, and so does painting what was done, which has no month.
  for (const node of $("views").children) {
    node.hidden = (allocating && !["half", "day", "week"].includes(node.value)) || ((painting || timing) && node.value === "month");
    node.toggleAttribute("aria-current", node.value === view);
  }
  $("brush-tools").hidden = !allocating;
  $("coordinate").hidden = Boolean(painting || timing || allocating || planning); // only for adding tasks, not in the goal modes
  if (typeof renderPlanning === "function") renderPlanning();
  $("grid").classList.toggle("with-brush", Boolean(!planning && paintingWith()));
  queueMicrotask(showPaintingWith); // once the bar or the Rough-schedule tools have settled which goal it is
  if (typeof renderWeekPlan === "function") renderWeekPlan(); // above the calendar in every mode
  if (planning) return;
  if (allocating) return renderAllocate();
  const full = { weekday: "long", day: "numeric", month: "long" };
  const size = SPANS[view];
  if (view === "three" && following) {
    cursor = todayKey();
    from = windowFor(size, minutesNow());
  }
  HOUR = { three: 128, quarter: 80 }[view] ?? 64;
  const monday = weekStart(cursor);
  $("range").textContent = size ? `${format(cursor, full)}, ${timeOf(from)} to ${timeOf(from + size)}` : {
    day: () => format(cursor, full),
    week: () => `${format(monday, { day: "numeric", month: "short" })} to ${format(addDays(monday, 6), { day: "numeric", month: "short", year: "numeric" })}`,
    month: () => format(cursor, { month: "long", year: "numeric" }),
  }[view]();

  const scroller = $("grid").querySelector(".scroll");
  const scrolled = scroller?.scrollTop, across = scroller?.scrollLeft;
  $("grid").replaceChildren(view === "month" ? monthGrid()
    : view === "week" ? timeGrid([0, 1, 2, 3, 4, 5, 6].map(i => addDays(monday, i)), 0, 1440)
    : view === "day" ? timeGrid([cursor], 0, 1440)
    : timeGrid([cursor], from, from + size));
  // Keep the scroll position across redraws; start a new view at the useful part.
  const key = `${view} ${size ? from : ""}`;
  const next = $("grid").querySelector(".scroll");
  // Skip the small hours.
  const skip = view === "day" || view === "week" ? 7 : view === "half" && from === 0 ? 6 : 0;
  if (next) next.scrollTop = key === scrollKey ? scrolled : skip * HOUR;
  if (next && across) next.scrollLeft = across;
  scrollKey = key;
  renderGoalFit();
}

function renderPicked() {
  const task = picked && find(picked.id);
  $("picked").hidden = !task && !selected;
  document.body.classList.toggle("placing", Boolean(task));
  if (task) {
    $("picked").replaceChildren(element("span", { textContent: `Now click a time for “${shortName(task)}”.` }),
      button("Cancel", () => { picked = null; render(); }));
  } else if (selected) {
    const { date, time } = selected;
    const when = `${format(date, { weekday: "short", day: "numeric", month: "short" })}${time ? ` at ${time}` : ""}`;
    $("picked").replaceChildren(element("span", { textContent: `${when} selected. Choose an event.` }),
      element("span", { className: "actions" },
        button("Choose", () => { adding = true; painting = allocating = timing = false; planning = null; showTab("events"); $("tabs-card").scrollIntoView(); }, { className: "narrow-only primary" }),
        button("New", () => openNew(date, time ?? null)),
        button("Cancel", () => { selected = null; render(); })));
  }
}

// The button for the mode of adding tasks to the calendar: painting stops and the goals' palette folds away.
function addTasksButton() {
  const b = button("Add tasks", () => setMode("add"), { className: adding ? "primary" : "" });
  b.setAttribute("aria-pressed", adding);
  return b;
}

// Turns to a mode ("brainstorm", "prioritize", "allocate", "paint" or "add"). So that it is quick, only the calendar's part of the
// page is drawn again: the tabs below stay as they are.
function setMode(mode) {
  const starting = mode === "allocate" && !allocating;
  // Switching to another painting mode, its first touch is warned of again (warnedOfPaint).
  if (starting || (mode === "paint" && !painting) || (mode === "timesheet" && !timing)) touchWarned = false;
  const wasAdding = adding;
  if (starting || (mode === "paint" && !painting)) modeSince = Date.now();
  // A mode that shows one of two weeks is entered on this week.
  if (starting) roughWeekShown = 0;
  if (mode === "prioritize" && planning !== "prioritize") {
    priorityWeek = 0;
    tapExplained = false; // the first tap on a goal is explained again
  }
  allocating = mode === "allocate";
  painting = mode === "paint";
  if (mode === "timesheet" && !timing) { tsUndone = []; tsNotice = ""; tsSelecting = false; tsSelected = null; }
  timing = mode === "timesheet";
  adding = mode === "add";
  planning = mode === "brainstorm" || mode === "prioritize" ? mode : null;
  // Allocating starts on the screen's default view; the other views it has can be chosen from there.
  if (starting) setView(defaultView());
  // An event waiting for a place, or a place waiting for an event, is for the calendar of hours, not the rough one.
  if (allocating || planning || timing) picked = selected = null;
  renderPicked();
  renderCalendar();
  followMode(wasAdding);
  // In Rough-schedule goals a goal's card can be clicked to paint with it.
  if (typeof markBrushCards === "function") markBrushCards();
}

// Nothing below the calendar is built until it is needed (plan.html says when); until then, asking for it is only noted.
// Then only the tab showing is drawn, and each other one when it is turned to.
let tabsBuilt = false, tabsWanted = false;
let buildTabs = () => { tabsWanted = true; };
let fetchPanel = () => {}; // Fetches the scripts of a tab that has its own (plan.html).

function drawTab() {
  if (tab === "events") renderLists();
  else if ((tab === "goals" || tab === "progress") && typeof renderGoalTab === "function") renderGoalTab();
  else fetchPanel(tab);
}

function render() {
  if (tabsBuilt && tab === "events") renderLists();
  renderPicked();
  renderCalendar();
  if (tabsBuilt && tab !== "events") drawTab();
  if (tab === "timesheet") renderTimesheetTab();
}

// ---- Tabs below the calendar ----

const TABS = { goals: "Goals", events: "Events", meetings: "Meetings", timesheet: "Timesheet", content: "Content", progress: "Progress", commemorations: "Commemorations" };
let tab = "events";

// Shows a tab. The tabs of the goals and their progress are drawn when they are shown.
function showTab(id) {
  if (!TABS[id]) return;
  tab = id;
  buildTabs();
  const frame = $("meeting-frame");
  if (id === "meetings" && !frame.src) frame.src = frame.dataset.src;
  markTab();
  render();
}
// Marks the chosen tab's button, and shows its panel alone.
function markTab() {
  for (const node of $("tab-list").children) {
    const on = node.dataset.tab === tab;
    node.setAttribute("aria-selected", on);
    node.tabIndex = on ? 0 : -1;
    $(`tab-${node.dataset.tab}`).hidden = !on;
  }
}
// Add tasks goes with the Events tab, the Timesheet mode with its tab, and the other modes, which are about goals, with the
// Goals tab: turning from one kind to another changes these over. Not through showTab, which would build the tabs early and
// draw everything again. The tab turned to is drawn once the calendar is on the screen.
function followMode(wasAdding) {
  const kind = timing ? "timesheet" : adding ? "events" : "goals";
  const from = wasAdding ? "events" : tab === "timesheet" ? "timesheet" : "goals";
  if (tab !== from || tab === kind) return;
  tab = kind;
  markTab();
  if (kind === "timesheet") renderTimesheetTab();
  else if (tabsBuilt) requestAnimationFrame(() => setTimeout(drawTab));
}
$("tab-list").append(...Object.entries(TABS).map(([id, text]) => {
  const node = button(text, () => showTab(id), { id: `tab-button-${id}`, role: "tab" });
  node.dataset.tab = id;
  node.setAttribute("aria-controls", `tab-${id}`);
  return node;
}));
// The meeting page in its frame is as tall as it is.
// The frame is as tall as what it holds, so its calendar is told the window's height, to be as tall as the one here.
const tellMeetingHeight = () => $("meeting-frame").contentDocument?.documentElement?.style.setProperty("--window-height", `${innerHeight}px`);
addEventListener("resize", tellMeetingHeight);
$("meeting-frame").onload = () => {
  const doc = $("meeting-frame").contentDocument;
  if (!doc) return;
  tellMeetingHeight();
  // Its own height, not scrollHeight, which is never less than the frame's, so that the frame shrinks too.
  new ResizeObserver(() => { $("meeting-frame").style.height = `${doc.documentElement.offsetHeight}px`; }).observe(doc.body);
};
// The arrow keys move along the tabs.
$("tab-list").onkeydown = event => {
  const ids = Object.keys(TABS), step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
  if (!step && event.key !== "Home" && event.key !== "End") return;
  event.preventDefault();
  const next = event.key === "Home" ? 0 : event.key === "End" ? ids.length - 1 : (ids.indexOf(tab) + step + ids.length) % ids.length;
  showTab(ids[next]);
  $(`tab-button-${ids[next]}`).focus();
};
markTab();

// ---- Editor ----

// The details say what an event is; where it is on the calendar is set there.
let editing = null; // { task, occurrence, at } where "at" is the place for a new one.

function openNew(date, time) {
  selected = null;
  render();
  openEditor(null, null, { date, time });
}

// One of the places an event is on the calendar, in words.
function placeName(repeat, place) {
  const year = place.date.slice(0, 4) === todayKey().slice(0, 4) ? undefined : "numeric";
  const day = format(place.date, { weekday: "short", day: "numeric", month: "short", year });
  const time = place.time ? ` at ${place.time}` : ", any time";
  if (repeat === "once") return `${day}${time}`;
  const weekly = repeat === "weekly" || ["twice", "thrice", "four", "five", "six"].includes(repeat);
  return `${weekly ? `${format(place.date, { weekday: "long" })}s` : REPEATS[repeat]}${time}, from ${day}`;
}

// An event's places, with those taken off since its details were opened, which can be kept after all.
const allPlaces = task => [...task.places, ...editing.gone.filter(p => !task.places.some(q => q.id === p.id))];

// The scheduled times, each of which can be taken off: at once, or for a new event when it is saved.
function listTimes() {
  const { task, removing } = editing;
  const places = allPlaces(task).sort((a, b) => `${a.date} ${a.time || ""}`.localeCompare(`${b.date} ${b.time || ""}`));
  $("e-times").hidden = !places.length;
  $("e-times").querySelector("summary").textContent = `Scheduled times (${places.length - removing.size})`;
  $("e-time-list").replaceChildren(...places.map(place => {
    const name = placeName(task.repeat, place);
    const gone = removing.has(place.id);
    const toggle = button(gone ? "Keep" : "Remove", () => {
      removing[gone ? "delete" : "add"](place.id);
      autosave($("e-times"));
      listTimes();
      $("e-time-list").querySelector(`[data-id="${place.id}"]`).focus();
    }, { ariaLabel: `${gone ? "Keep" : "Remove"} ${name}` });
    toggle.dataset.id = place.id;
    return element("li", { className: gone ? "gone" : "" }, element("span", { textContent: name }), toggle);
  }));
}

// The description Google Calendar gave the event, if it was copied from there, as read-only text.
function showDetails(details) {
  const parts = !details ? [] : [
    details.description && element("p", { className: "notes", textContent: details.description }),
  ].filter(Boolean);
  $("e-details").replaceChildren(...parts);
  $("e-details").hidden = !parts.length;
}

// Asks before something is removed or deleted, in the editor: the question, then the
// button that does it and one that doesn't. Cancel has the focus, so Enter is safe.
function ask(question, yes, action, below = null) {
  const box = $("e-confirm");
  // The question to take it off the calendar appears just below that button; the others, above Save.
  if (below) below.after(box); else $("e-save").parentElement.before(box);
  const cancel = button("Cancel", () => { box.hidden = true; });
  box.replaceChildren(element("span", { textContent: question }), button(yes, () => { box.hidden = true; action(); }, { className: "danger" }), cancel);
  box.hidden = false;
  cancel.focus();
}

// The people in the event, one to a line with a way to take each off, and a line to add another.
function listPeople() {
  $("e-people").replaceChildren(...editing.people.map((person, i) => {
    const name = person.name || person.email;
    return element("li", { className: "person" },
      element("span", {}, element("strong", { textContent: name }), person.name ? element("small", { className: "muted", textContent: ` ${person.email}` }) : ""),
      button("Remove", () => ask(`Remove ${name} from this event?`, "Remove", () => { editing.people.splice(i, 1); listPeople(); autosave($("e-with")); $("e-p-name").focus(); }), { ariaLabel: `Remove ${name}` }));
  }));
}

// Adds the person typed in the line below the list. Gives a problem to show, or "" if all is well.
function addPerson() {
  const email = $("e-p-email").value.trim().toLowerCase();
  const name = $("e-p-name").value.trim();
  if (!email && !name) return "";
  if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email)) return "Give the email address of the person to add.";
  if (!editing.people.some(g => g.email === email)) editing.people.push({ name, email });
  $("e-p-name").value = $("e-p-email").value = "";
  listPeople();
  return "";
}

// Says where an event came from, and for one from Google Calendar whether it still follows
// Google's day and time. Moving it here stops that, until it is told to follow Google again.
function showOrigin(task) {
  const line = $("e-origin");
  line.replaceChildren();
  line.hidden = !task.gcal;
  if (!task.gcal) return;
  const found = (store.get("gcal") || {})[task.gcal];
  const open = found?.eid ? element("a", { href: `https://calendar.google.com${found.u || "/calendar"}/r/eventedit/${found.eid}`,
    textContent: "Open it in Google Calendar", target: "_blank", rel: "noopener noreferrer" }) : "";
  if (inSync(task)) {
    line.append("From Google Calendar. Its name, day and time follow Google's, until you move it here. ", open);
    return;
  }
  line.append("From Google Calendar, but moved here, so its day and time no longer follow Google's. ", open, " ",
    button("Follow Google again", closeThen(({ task: t }) => {
      const seen = t.gcalSeen;
      const [place] = t.places;
      replace({ ...t, places: place ? [{ ...place, date: seen.date, time: seen.time || null, length: seen.length, moved: {} }] : t.places },
        `${shortName(t)} follows Google Calendar again`);
    })));
}

function openEditor(id, occurrence = null, at = null) {
  // A new one made inside a goal's area on the calendar starts out for that goal.
  const task = at ? { id: newId(), title: "", repeat: "once", length: 30, due: null, dueTime: null, done: false, places: [], goal: goalAt(at.date, at.time) } : find(id);
  editing = { task, occurrence, at, removing: new Set(), gone: [], stale: false };
  $("e-times").open = false;
  listTimes();
  const repeats = task.repeat !== "once";
  $("e-title").value = task.title;
  $("e-repeat").value = task.repeat;
  $("e-due").value = task.due || "";
  $("e-due-time").value = task.dueTime || "";
  $("e-hours").value = task.hours || "";
  $("e-days").value = task.days || "";
  // The minutes it takes up on the calendar (changed by resizing it there), else those it was given.
  // With several times on the calendar, the total of them; that is changed by resizing them there.
  const total = timeAllocated(task), several = task.repeat === "once" && task.places.filter(p => p.time).length > 1;
  const minutes = several ? total : occurrence?.length ?? task.places[0]?.length ?? task.length;
  editing.length = minutes;
  const lengths = Array.from({ length: 16 }, (_, i) => (i + 1) * 15);
  if (!lengths.includes(minutes)) lengths.push(minutes);
  $("e-length").replaceChildren(...lengths.sort((a, b) => a - b).map(value => element("option", { value, textContent: lengthName(value) })));
  $("e-length").value = minutes;
  $("e-length").disabled = several;
  $("e-length").title = several ? "The total of its times on the calendar. Resize them there to change it." : "";
  // The timed types, then the all-day ones.
  $("e-kind").replaceChildren(...Object.entries(EVENT_TYPES).map(([value, textContent]) => element("option", { value, textContent })),
    ...Object.entries(OCCASIONS).map(([value, name]) => element("option", { value, textContent: name.replace(/ies$/, "y").replace(/s$/, "") })));
  $("e-kind").value = kindOf(task) || eventTypeOf(task);
  // The goal it is for, if any: the Goal Shepherd counts it towards that goal. A goal since met or deleted is still shown if it was chosen.
  $("e-goal").replaceChildren(...goalChoices(inGoalOrder(store.get("goals")), task).map(o => element("option", { value: o.value, textContent: o.value ? o.label : "None" })));
  $("e-goal").value = task.goal || "";
  $("e-travel-h").value = task.travel >= 60 ? Math.floor(task.travel / 60) : "";
  $("e-travel-m").value = task.travel % 60 || "";
  $("e-how").replaceChildren(...["", "Zoom", "Google Meet", "Teams", "Webex", "Phone", "In person", "Other"].map(v => element("option", { value: v, textContent: v || "Not said" })));
  $("e-where").value = task.where || "";
  $("e-how").value = task.how || "";
  $("e-link").value = task.link || "";
  editing.people = (task.people || []).map(g => ({ ...g }));
  $("e-p-name").value = $("e-p-email").value = "";
  listPeople();
  showDetails(task.details);
  showOrigin(task);
  $("e-done").checked = occurrence ? occurrence.done : task.done;
  editing.done = $("e-done").checked;
  $("e-warning").hidden = true;
  $("e-confirm").hidden = true;
  showActions();
  // An event there already is saved as it is changed; a new one when Save is pressed.
  $("e-save").textContent = at ? "Save" : "Close";
  for (const node of $("edit").querySelectorAll(".flash-saved, .flash-failed")) node.classList.remove("flash-saved", "flash-failed");
  syncEditor();
  editing.saved = formState();
  $("editor").showModal();
}

function showActions() {
  const { task, occurrence, at, stale } = editing;
  const repeats = task.repeat !== "once";
  // The occurrence clicked may have been taken off, or no longer be one once "How often" is changed.
  const there = occurrence && task.places.some(p => p.id === occurrence.place.id);
  const one = there && !stale;
  // A repeat is ticked off one occurrence at a time, so only offer it for one.
  $("e-done-line").hidden = Boolean(at) || (repeats && !one);
  $("e-move-all").hidden = !one || !repeats;
  $("e-skip").hidden = !one || !repeats;
  $("e-remove").hidden = !there;
  $("e-clear").hidden = Boolean(there) || !task.places.length;
  // A block on the calendar is only a link to the event: delete that from the list.
  $("e-delete").hidden = Boolean(at || occurrence);
  offerTimesheet();
}

// "Add to timesheet" shows for an event already saved, whose goal keeps one.
function offerTimesheet() {
  $("e-timesheet").hidden = Boolean(editing.at) || !tsGoals().some(g => g.id === $("e-goal").value);
}

// Finishing by a date only makes sense for something done once.
function syncEditor() {
  // Each type shows only its own fields; what is typed into the others is kept, hidden.
  const type = $("e-kind").value;
  for (const [id, shown] of [["e-where-line", "event"], ["e-travel-line", "event"], ["e-how-line", "meeting"], ["e-link-line", "meeting"], ["e-with", "meeting"]]) $(id).hidden = type !== shown;
  $("e-finish").hidden = $("e-repeat").value !== "once";
}

// The event as the details now say it, from "task" with "places". What cannot be taken as typed is left as it
// was, and "problem" says why.
function formEvent(task, places) {
  let problem = "";
  const title = $("e-title").value.trim() || task.title;
  if (!$("e-title").value.trim()) problem = "Write what it is.";
  const repeat = $("e-repeat").value;
  let due = repeat === "once" && $("e-due").value || null;
  let dueTime = repeat === "once" && $("e-due-time").value || null;
  if (dueTime && !due) {
    problem ||= "Pick the day to finish by, or clear the time.";
    [due, dueTime] = [task.due, task.dueTime];
  }
  const hours = repeat === "once" && Number($("e-hours").value) > 0 ? Number($("e-hours").value) : null;
  const days = repeat === "once" && Number($("e-days").value) > 0 ? Number($("e-days").value) : null;
  const length = Number($("e-length").value);
  let link = $("e-link").value.trim();
  if (link && !/^https:\/\//i.test(link)) {
    problem ||= "A meeting link must start with https://.";
    link = task.link || "";
  }
  const travel = (Number($("e-travel-h").value) || 0) * 60 + (Number($("e-travel-m").value) || 0);
  const meeting = { travel, where: $("e-where").value.trim(), how: $("e-how").value || meetingFields({ links: [link] }).how, link, people: [...editing.people] };
  // The kind is kept as it was unless it has been changed.
  // A timed type is kept as "type"; moving off a birthday, anniversary or festival sets the kind to none.
  const chosen = $("e-kind").value, was = kindOf(task);
  const kind = OCCASIONS[chosen] ? (chosen === was ? {} : { kind: chosen }) : was ? { kind: "" } : {};
  const type = OCCASIONS[chosen] ? {} : { type: chosen };
  let next = { ...task, ...meeting, ...kind, ...type, title, repeat, due, dueTime, hours, days, length, goal: $("e-goal").value || undefined, places };
  // A new pattern or length applies everywhere the event already is.
  if (repeat !== task.repeat) {
    next.done = false;
    next.places = next.places.map(p => ({ ...p, moved: {}, done: {} }));
  }
  if (length !== editing.length) next.places = next.places.map(p => ({ ...p, length, moved: {} }));
  return { next, kind, length, problem };
}

function showWarning(problem) {
  $("e-warning").textContent = problem;
  $("e-warning").hidden = !problem;
}

// What is in the details, to tell whether anything has changed since it was last saved.
const formState = () => JSON.stringify([...["title", "kind", "goal", "where", "travel-h", "travel-m", "how", "link", "due", "due-time", "hours", "days", "repeat", "length"]
  .map(id => $(`e-${id}`).value), editing.people, [...editing.removing]]);

// The border of what was changed flashes green once the server has it, red if it was not saved.
function flashField(node, ok) {
  if (!node) return;
  node.classList.remove("flash-saved", "flash-failed");
  void node.offsetWidth; // so that the flash starts over
  node.classList.add(ok ? "flash-saved" : "flash-failed");
}

// Saves a change to an event that is there already, as soon as it is made. "field" is what was changed.
// Returns the problem with what is typed, if any.
function autosave(field) {
  const task = !editing.at && find(editing.task.id);
  if (!task) return "";
  if (formState() === editing.saved) return "";
  const all = allPlaces(task);
  const { next, kind, length, problem } = formEvent(task, all.filter(p => !editing.removing.has(p.id)));
  editing.gone = all.filter(p => editing.removing.has(p.id));
  editing.length = length;
  editing.saved = formState();
  showWarning(problem);
  // What was not taken as typed flashes red.
  if (problem) flashField(field, false);
  if (JSON.stringify(withTotal(next)) === JSON.stringify(task)) return problem;
  const sent = replace(next, `Saved ${shortName(next)}`);
  editing.task = find(task.id);
  if (next.repeat !== task.repeat) {
    editing.stale = true;
    $("e-done").checked = editing.done = editing.task.done;
  }
  // A kind chosen here puts the event on the permanent list of birthdays and anniversaries.
  if (kind.kind) updateOccasions(store, tasks);
  if (next.how && $("e-how").value !== next.how) {
    $("e-how").value = next.how;
    editing.saved = formState();
  }
  showActions();
  showOrigin(editing.task);
  if (!problem) sent.then(() => flashField(field, !document.getElementById("store-warning")));
  return problem;
}

// The Save button (Close, for an event there already) and Enter.
function save(event) {
  const personProblem = addPerson();
  if (!editing.at) {
    const problem = personProblem || autosave(null);
    if (problem) {
      event.preventDefault();
      showWarning(problem);
    }
    return;
  }
  const { task, at } = editing;
  const { next, kind, problem } = formEvent(task, task.places.filter(p => !editing.removing.has(p.id)));
  if (problem || personProblem) {
    event.preventDefault();
    showWarning(problem || personProblem);
    return;
  }
  commit([...tasks, addPlace(next, at.date, at.time ?? null, newId)], `Added ${shortName(next)}`);
  // A kind chosen here puts the event on the permanent list of birthdays and anniversaries.
  if (kind.kind) updateOccasions(store, tasks);
}

function closeThen(action) {
  return () => { $("editor").close(); action(editing); };
}

// ---- Set up ----

$("e-kind").onchange = syncEditor;
$("e-p-add").onclick = () => {
  const problem = addPerson();
  showWarning(problem);
  if (!problem) autosave($("e-with"));
};
// The new person's boxes are saved by "Add", and Done by its own switch.
$("edit").addEventListener("change", event => {
  if (!["e-done", "e-p-name", "e-p-email"].includes(event.target.id)) autosave(event.target);
});
// Closing with the cursor still in a box keeps what was typed there.
$("editor").addEventListener("cancel", () => autosave(null));
// Enter in the new person's boxes adds them, not saves the whole event.
for (const box of [$("e-p-name"), $("e-p-email")]) box.onkeydown = event => { if (event.key === "Enter") { event.preventDefault(); $("e-p-add").click(); } };

for (const select of [$("e-repeat")]) {
  select.append(...Object.entries(REPEATS).map(([value, textContent]) => element("option", { value, textContent })));
}
$("views").append(...Object.entries(VIEWS).map(([value, textContent]) => button(textContent, () => openView(value), { value })));

// A click on an empty part of the calendar asks only what the event is; it is put there once, for half an hour.
let slot = null;
$("add").onsubmit = event => {
  event.preventDefault();
  const title = $("title").value.trim();
  if (!title || !slot) return;
  const { date, time, goal } = slot;
  const task = { id: newId(), title, repeat: "once", length: NEW_LENGTH, due: null, dueTime: null, done: false, places: [], ...(goal && { goal }) };
  slot = null;
  $("add").reset();
  $("quick").close();
  const when = `${shortDay(date)}${time ? ` at ${time}` : ""}`;
  commit([...tasks, addPlace(task, date, time ?? null, newId)], `${shortName(task)}: ${when}`);
};
// A to-do is an event with no place on the calendar yet.
$("new-todo").onsubmit = event => {
  event.preventDefault();
  const title = $("todo-title").value.trim();
  if (!title) return;
  $("todo-title").value = "";
  commit([...tasks, { id: newId(), title, repeat: "once", length: NEW_LENGTH, due: null, dueTime: null, done: false, places: [] }], `${shortName({ title })}: added to your list`);
};
$("quick-cancel").onclick = () => $("quick").close();
$("quick").onclose = () => { slot = null; $("add").reset(); };
// Enter saves; Shift+Enter starts a new line.
for (const [area, form] of [[$("title"), $("add")], [$("e-title"), $("edit")]]) {
  area.onkeydown = event => {
    if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
    event.preventDefault();
    form.requestSubmit(form === $("edit") ? $("e-save") : undefined);
  };
}
$("prev").onclick = () => step(-1);
$("next").onclick = () => step(1);
$("today").onclick = () => { cursor = todayKey(); scrollKey = ""; openView(view); };
$("undo").onclick = () => {
  tasks = previous;
  store.set("tasks", tasks);
  $("status").hidden = true;
  render();
};
$("e-repeat").onchange = syncEditor;
$("edit").onsubmit = save;
$("e-goal").addEventListener("change", offerTimesheet);
$("e-timesheet").onclick = () => {
  const { task, occurrence } = editing;
  const title = $("e-title").value.trim().split("\n")[0] || shortName(task), goal = $("e-goal").value;
  autosave(null);
  $("editor").close();
  // Its time on the calendar, to the quarter hour; with none, the times are picked.
  const start = occurrence?.time ? Math.floor(minutesOf(occurrence.time) / TIMESHEET_STEP) * TIMESHEET_STEP : null;
  const end = start === null ? null : Math.min(1440, Math.ceil((minutesOf(occurrence.time) + occurrence.length) / TIMESHEET_STEP) * TIMESHEET_STEP);
  openEntry({ goal, date: occurrence?.date ?? todayKey(), start, end, note: title });
};
setUpEntryForm();
$("e-close").onclick = () => { autosave(null); $("editor").close(); };
// Switching Done saves at once, and the capsule's border flashes green.
$("e-done").onchange = () => {
  const { task, occurrence } = editing, value = $("e-done").checked;
  replace(withDone(task, occurrence?.place.id, occurrence?.orig, value), `${shortName(task)} marked ${value ? "done" : "not done"}`);
  editing.task = find(task.id);
  editing.done = value;
  const line = $("e-done-line");
  line.classList.remove("flash-saved", "flash-failed");
  void line.offsetWidth; // so that the flash starts over
  line.classList.add(document.getElementById("store-warning") ? "flash-failed" : "flash-saved");
};
$("e-move-all").onclick = closeThen(({ task, occurrence }) => pickUp(task.id, { ...moveOf(occurrence), onlyThis: false }));
// Each of these asks first, then closes the editor and does it.
const askThen = (question, yes, action, below = null) => () => ask(question, yes, closeThen(action), below);
$("e-skip").onclick = askThen("Skip this one?", "Skip", ({ task, occurrence }) =>
  replace(moveOne(task, occurrence.place.id, occurrence.orig, null, null), `Skipped ${shortName(task)} this time`));
$("e-remove").onclick = askThen("Take this off the calendar?", "Take off", ({ task, occurrence }) =>
  replace({ ...task, places: task.places.filter(p => p.id !== occurrence.place.id) }, `Took ${shortName(task)} off the calendar`), $("e-clear"));
$("e-clear").onclick = askThen("Take this off the calendar? It goes back on your list.", "Take off", ({ task }) =>
  replace({ ...task, places: [] }, `${shortName(task)} is back on your list`), $("e-clear"));
$("e-delete").onclick = askThen("Delete this event and its scheduled times?", "Delete", ({ task }) =>
  commit(tasks.filter(t => t.id !== task.id), `Deleted ${shortName(task)}`));
addEventListener("keydown", event => {
  if (event.key !== "Escape" || $("editor").open) return;
  if (picked || selected || held) { picked = selected = held = null; render(); }
});
// Another tab changed the plan.
// Copies new events from Google Calendar pages the extension has seen.
function importCalendar() {
  const classified = classifyByOccasions(tasks, updateOccasions(store, tasks));
  const { tasks: next, imported, count, removed, deleted } = importEvents(classified, store.get("gcal") || {},
    store.get("prefs")?.gcalImported || [], newId, todayKey());
  if (next === tasks) return;
  if (next === classified) return commit(next, "Marked an event as a birthday or anniversary that is already saved as one");
  store.set("prefs", { ...store.get("prefs"), gcalImported: imported });
  const plural = n => `${n} event${n === 1 ? "" : "s"}`;
  commit(next, [count && `Copied ${plural(count)} from Google Calendar`, removed && `removed ${plural(removed)} that were repeats or had no name`, deleted && `removed ${plural(deleted)} deleted from Google Calendar`]
    .filter(Boolean).join(", ").replace(/^./, c => c.toUpperCase()) || "Updated events from Google Calendar");
}
addEventListener("store", event => { if (event.detail === "gcal") importCalendar(); });
addEventListener("store", event => { if (event.detail === "goals" || event.detail === "routine" || event.detail === "shifts" || event.detail === "actuals" || event.detail === TIMESHEET_KEY || event.detail === "goal-history" || event.detail === NEXT_KEY || event.detail === PRIORITY_KEY) render(); });
addEventListener("store", event => { if (event.detail === "tasks") { tasks = load(); previous = null; $("status").hidden = true; render(); } });
// Move the "now" line along, but never in the middle of a drag.
setInterval(() => { if (!picked && !resizing) render(); }, 60000);
if (SPANS[view]) from = windowFor(SPANS[view], minutesNow());

// A screen that becomes narrow or wide, as when a tablet is turned, takes up that width's view.
narrow.addEventListener("change", () => {
  view = savedView();
  if ((allocating && !["half", "day", "week"].includes(view)) || ((painting || timing) && view === "month")) view = defaultView();
  if (SPANS[view]) from = windowFor(SPANS[view], minutesNow());
  render();
});
// Only the calendar. What is copied from Google Calendar follows once it is on the screen, and the tabs when needed (plan.html).
renderPicked();
renderCalendar();
// "Show" on the Events page links here to turn the calendar to that event.
if (location.hash.startsWith("#show=")) {
  const task = find(decodeURIComponent(location.hash.slice(6)));
  history.replaceState(null, "", location.pathname);
  const o = task && showAfter(task, todayKey(), undefined);
  if (o) { lastShown.set(task.id, o); reveal(o); }
}
function openMeetings() {
  showTab("meetings");
  $("tabs-card").scrollIntoView();
}
$("coordinate").onclick = openMeetings;
// A link to "#meetings" opens the Meetings tab, one to "#create" lands on the form for a new goal, and one to "#content" on the saved content (with "?goal=" for one goal's).
function openHash() {
  if (location.hash === "#meetings") {
    history.replaceState(null, "", location.pathname + location.search);
    return openMeetings();
  }
  // "#insert=" (from a Shepherd's suggestion) picks up a to-do, so that the next click on the calendar places it.
  if (location.hash.startsWith("#insert=")) {
    const id = decodeURIComponent(location.hash.slice(8));
    history.replaceState(null, "", location.pathname + location.search);
    if (!find(id)) return;
    painting = allocating = timing = false;
    planning = selected = null;
    picked = { id, move: null };
    render();
    $("picked").scrollIntoView({ block: "nearest" });
    return;
  }
  // "#task=" shows a task where it is in the list, which may not be built yet.
  if (location.hash.startsWith("#task=")) {
    sought = decodeURIComponent(location.hash.slice(6));
    history.replaceState(null, "", location.pathname + location.search);
    showTab("events");
    return;
  }
  if (location.hash !== "#create" && location.hash !== "#content") return;
  const create = location.hash === "#create";
  history.replaceState(null, "", location.pathname + location.search);
  showTab(create ? "goals" : "content");
  if (create) $("goal-name").focus();
}
openHash();
addEventListener("hashchange", openHash);
// A card on the Events page links here to open that event's details.
if (location.hash.startsWith("#todo=")) {
  const id = decodeURIComponent(location.hash.slice(6));
  history.replaceState(null, "", location.pathname);
  if (find(id)) openEditor(id);
}
