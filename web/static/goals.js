// The Goals page: each goal's hours on a week that repeats until the goal is met.
// Kept in the user's account (store.js). The slot rules are in goals-core.js.

const $ = id => document.getElementById(id);
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const WEEK = [1, 2, 3, 4, 5, 6, 0];
const HOUR = 56;
const COLOURS = ["#3f5bd9", "#0f8a6a", "#c2571a", "#9b3fc4", "#c4314b", "#7a7a10", "#0b7fa8"];

function element(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}
const button = (text, onclick, props = {}) => element("button", { type: "button", textContent: text, onclick, ...props });

function load() {
  return store.get("goals") || [];
}
let goals = load();
let current = goals.find(g => !g.met)?.id;
// The goal whose deletion is being confirmed.
let doomed;

const clock = m => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const goalOf = id => goals.find(g => g.id === id);

function save() {
  keep();
  render();
}

// Saves, then tells the extension, which enforces any limits on a goal's hours.
function keep() {
  store.set("goals", goals).then(() => window.postMessage({ from: "minclutter-page", type: "goals" }, location.origin));
}

function change(id, edit) {
  goals = goals.map(g => g.id === id ? edit(g) : g);
  save();
}

function pick(id) {
  current = id;
  render();
}

// Follows the pointer until it is let go. A cancelled touch changes nothing.
function follow(move, done) {
  const end = event => {
    removeEventListener("pointermove", move);
    removeEventListener("pointerup", end);
    removeEventListener("pointercancel", end);
    done(event.type === "pointerup");
  };
  addEventListener("pointermove", move);
  addEventListener("pointerup", end);
  addEventListener("pointercancel", end);
}

const minutesAt = (column, y) => (y - column.getBoundingClientRect().top) / HOUR * 60;

function place(node, slot) {
  node.style.top = `${slot.start / 60 * HOUR}px`;
  node.style.height = `${(slot.end - slot.start) / 60 * HOUR - 1}px`;
  // Half an hour or less has room for one line only.
  node.classList.toggle("short", slot.end - slot.start <= 30);
}

// Giving a goal hours puts it to use, so it becomes active.
const addHours = (id, slot) => change(id, g => {
  const goal = reopened(goals, g);
  return { ...goal, slots: join(goal.slots, slot) };
});

// A mouse drags out a new slot; a tap makes an hour, so that swiping still scrolls.
function startDrawing(event, column, day) {
  const goal = goalOf(current);
  if (event.button !== 0 || !goal || goal.met || event.target.closest(".block")) return;
  const used = taken(goals);
  const anchor = minutesAt(column, event.clientY);
  if (event.pointerType !== "mouse") {
    follow(() => {}, ok => {
      const from = Math.floor(anchor / 60) * 60;
      const slot = ok && drawn(used, day, anchor, from + 60);
      if (slot) addHours(goal.id, slot);
    });
    return;
  }
  let slot = drawn(used, day, anchor, anchor);
  if (!slot) return;
  const ghost = element("div", { className: "block" });
  ghost.style.setProperty("--c", goal.colour);
  const show = () => {
    place(ghost, slot);
    ghost.textContent = `${clock(slot.start)} to ${clock(slot.end)}`;
  };
  show();
  column.append(ghost);
  follow(e => {
    slot = drawn(used, day, anchor, minutesAt(column, e.clientY));
    show();
  }, ok => ok ? addHours(goal.id, slot) : render());
}

// Moves a slot, even to another day, or drags one of its edges. It never goes
// where another slot is: it stays at the last place that was free.
function startMoving(event, node, goal, old, edge) {
  event.preventDefault();
  event.stopPropagation();
  const used = taken(goals).filter(s => s.slot !== old);
  const grabbed = minutesAt(node.parentElement, event.clientY) - old.start;
  let slot = old;
  follow(e => {
    let column = node.parentElement;
    let next;
    if (edge) {
      const at = snap(minutesAt(column, e.clientY));
      next = edge === "top" ? { ...slot, start: Math.min(at, old.end - STEP) } : { ...slot, end: Math.max(at, old.start + STEP) };
    } else {
      column = document.elementFromPoint(e.clientX, e.clientY)?.closest("#week .times") ?? column;
      const length = old.end - old.start;
      const start = Math.min(snap(minutesAt(column, e.clientY) - grabbed), 1440 - length);
      next = { day: Number(column.dataset.day), start, end: start + length };
    }
    if (used.some(other => clashes(next, other))) return;
    slot = next;
    column.append(node);
    place(node, slot);
    node.querySelector("small").textContent = `${clock(slot.start)} to ${clock(slot.end)}`;
  }, ok => {
    if (ok && slot !== old) change(goal.id, g => ({ ...g, slots: join(g.slots.filter(s => s !== old), slot) }));
    else render();
  });
}

function block({ goal, slot }) {
  const mine = goal.id === current;
  const times = `${clock(slot.start)} to ${clock(slot.end)}`;
  const node = element("div", { className: mine ? "block" : "block other", title: `${goal.name}, ${times}` },
    element("span", { textContent: goal.name }), element("small", { textContent: times }));
  node.style.setProperty("--c", goal.colour);
  place(node, slot);
  if (!mine) {
    node.onclick = () => pick(goal.id);
    return node;
  }
  node.onpointerdown = event => { if (!event.target.closest("button")) startMoving(event, node, goal, slot); };
  for (const edge of ["top", "bottom"]) {
    const handle = element("div", { className: `handle ${edge}` });
    handle.onpointerdown = event => startMoving(event, node, goal, slot, edge);
    node.append(handle);
  }
  node.append(button("✕", () => change(goal.id, g => ({ ...g, slots: g.slots.filter(s => s !== slot) })),
    { ariaLabel: `Remove ${DAYS[slot.day]} ${times} from ${goal.name}` }));
  return node;
}

function weekGrid() {
  const head = element("div", { className: "line head" }, element("span", { className: "hours" }));
  const hours = element("div", { className: "hours" });
  for (let h = 0; h < 24; h++) hours.append(element("span", { textContent: clock(h * 60), style: `height:${HOUR}px` }));
  const body = element("div", { className: "line" }, hours);
  const used = taken(goals);
  for (const day of WEEK) {
    head.append(element("span", { className: "col", textContent: DAYS[day] }));
    const column = element("div", { className: "col times" });
    column.dataset.day = day;
    for (let h = 0; h < 24; h++) column.append(element("div", { className: "slot", style: `height:${HOUR}px` }));
    column.append(...used.filter(s => s.day === day).map(block));
    column.onpointerdown = event => startDrawing(event, column, day);
    body.append(column);
  }
  return element("div", { className: "timegrid days-7" }, head, element("div", { className: "scroll" }, body));
}

function total(goal) {
  const minutes = goal.slots.reduce((sum, s) => sum + s.end - s.start, 0);
  return minutes ? `${+(minutes / 60).toFixed(2)} h a week` : "No hours yet";
}

// The goals whose hours are expanded, so that redrawing keeps it so.
const expanded = new Set();

// A goal's hours, each removable, then a form that adds more by typing them, for
// exact times or without a mouse. Used on the card and in the details.
function hoursPanel(goal) {
  const rows = goal.slots.map(slot => {
    const times = `${DAYS[slot.day]} ${clock(slot.start)} to ${clock(slot.end)}`;
    return element("li", {}, element("span", { textContent: times }),
      button("✕", () => change(goal.id, g => ({ ...g, slots: g.slots.filter(s => s !== slot) })),
        { title: "Remove", ariaLabel: `Remove ${times} from ${goal.name}` }));
  });
  const list = element("ul", { className: "items hour-list" },
    ...(rows.length ? rows : [element("li", { className: "muted", textContent: "No hours yet" })]));
  // A met goal has given its hours back, so it takes no new ones.
  return goal.met ? [list] : [list, addForm(goal)];
}

function addForm(goal) {
  const day = element("select", {}, ...WEEK.map(d => new Option(DAYS[d], d)));
  const [start, end] = [0, 1].map(() => element("input", { type: "time", step: 900, required: true }));
  const form = element("form", { className: "slot-form" }, element("label", {}, "Day ", day),
    element("label", {}, "From ", start), element("label", {}, "to ", end),
    element("button", { className: "primary", textContent: "Add" }));
  form.oninput = () => end.setCustomValidity("");
  form.onsubmit = event => {
    event.preventDefault();
    const minutes = input => Number(input.value.slice(0, 2)) * 60 + Number(input.value.slice(3));
    const slot = { day: Number(day.value), start: minutes(start), end: minutes(end) || 1440 };
    const clash = taken(goals).find(other => other.goal.id !== goal.id && clashes(slot, other));
    end.setCustomValidity(slot.end <= slot.start ? "End after the start."
      : clash ? `These hours overlap “${clash.goal.name}”.` : "");
    if (!end.reportValidity()) return;
    current = goal.id;
    addHours(goal.id, slot);
  };
  return form;
}

function hoursSection(goal) {
  const section = element("details", { open: expanded.has(goal.id) }, element("summary", { textContent: "Hours" }), ...hoursPanel(goal));
  section.ontoggle = () => expanded[section.open ? "add" : "delete"](goal.id);
  return section;
}

// The links a goal lets past every limit. Learning resources are saved as
// "videos", which is all they once were.
const LINKS = [
  { key: "videos", title: "Learning resources", noun: "Learning resource", type: "url", placeholder: "Video, playlist, website or PDF link" },
  { key: "work", title: "Websites needed for work", noun: "Work website", type: "text", placeholder: "Website, such as github.com" },
];

function linksPanel(goal, { key, noun, type, placeholder }) {
  const links = goal[key] || [];
  const rows = links.map(url => element("li", {},
    element("a", { href: url, textContent: resourceLabel(url), target: "_blank", rel: "noopener noreferrer" }),
    button("✕", () => change(goal.id, g => ({ ...g, [key]: g[key].filter(v => v !== url) })),
      { title: "Remove", ariaLabel: `Remove ${resourceLabel(url)} from ${goal.name}` })));
  const input = element("input", { type, required: true, placeholder, ariaLabel: `${noun} for ${goal.name}` });
  const form = element("form", { className: "slot-form" }, input, element("button", { className: "primary", textContent: "Add" }));
  form.oninput = () => input.setCustomValidity("");
  form.onsubmit = event => {
    event.preventDefault();
    const url = webAddress(input.value);
    input.setCustomValidity(resourceLabel(url) ? "" : "Enter a web address. On YouTube, link to a video or playlist.");
    if (!input.reportValidity()) return;
    // Adding a link puts the goal to use, so it becomes active.
    change(goal.id, g => ({ ...reopened(goals, g), [key]: [...new Set([...(g[key] || []), url])] }));
  };
  return [element("p", { className: "muted", textContent: "While this goal is active, allowed at any time and not counted in your daily limits. Adding one makes the goal active. A website also allows the pages under it." }),
    element("ul", { className: "items hour-list" }, ...rows), form];
}

// The link sections that are expanded.
const showingLinks = new Set();

function linksSection(goal, kind) {
  const id = `${goal.id} ${kind.key}`;
  const section = element("details", { open: showingLinks.has(id) },
    element("summary", { textContent: kind.title }), ...linksPanel(goal, kind));
  section.ontoggle = () => showingLinks[section.open ? "add" : "delete"](id);
  return section;
}

const STATES = [["inactive", "Inactive"], ["active", "Active"], ["completed", "Completed"]];
const stateOf = goal => goal.met ? "completed" : goal.inactive ? "inactive" : "active";

// An inactive or completed goal gives its hours back.
function setState(id, state) {
  if (state !== "completed") current = id;
  change(id, g => state === "active" ? reopened(goals, g)
    : { ...g, met: state === "completed", inactive: state === "inactive" });
}

// Shows which state a goal is in; pressing another part switches to it.
function stateBand(goal) {
  return element("div", { className: "state-band", role: "group", ariaLabel: `State of ${goal.name}` },
    ...STATES.map(([state, label]) => {
      const on = state === stateOf(goal);
      const part = button(label, () => { if (!on) setState(goal.id, state); });
      part.setAttribute("aria-pressed", on);
      return part;
    }));
}

function card(goal) {
  const item = element("li", { className: `item goal${goal.id === current ? " current" : ""}` });
  item.dataset.id = goal.id;
  item.style.setProperty("--c", goal.colour);
  const grip = gripFor(item, goal.name, keepOrder);
  item.onpointerdown = event => startDrag(item, event, keepOrder);
  item.onclick = event => { if (!goal.met && !event.target.closest("button, details, .confirm")) pick(goal.id); };
  const picture = element("span", { className: "thumb", ariaHidden: "true" },
    element("span", { className: "letter", textContent: goal.met ? "✓" : [...goal.name][0].toUpperCase() }));
  const name = button(goal.name, () => { if (!goal.met) pick(goal.id); }, { className: "name" });
  if (!goal.met) name.setAttribute("aria-pressed", goal.id === current);
  const meta = element("span", { className: "muted", textContent: total(goal) });
  const details = button("Details", () => openDetails(goal.id), { className: "more" });
  const remove = button("✕", () => { doomed = goal.id; render(); }, { className: "close", title: "Delete", ariaLabel: `Delete ${goal.name}` });
  item.append(picture, name, element("div", { className: "row" }, meta, details),
    element("span", { className: "notch left" }, grip), element("span", { className: "notch right" }, remove),
    stateBand(goal));
  if (!goal.met) item.append(hoursSection(goal), ...LINKS.map(kind => linksSection(goal, kind)));
  if (doomed === goal.id) {
    item.append(element("span", { className: "confirm", role: "alert" }, element("span", { textContent: "Delete this goal and its hours?" }),
      button("Delete", () => { goals = goals.filter(g => g !== goal); save(); }, { className: "danger" }),
      button("Cancel", () => { doomed = null; render(); })));
  }
  return item;
}

// Saves the order the cards of one list are now in; the others stay put.
function keepOrder(list) {
  const ids = [...list.children].map(node => node.dataset.id);
  const moved = ids.map(goalOf);
  goals = goals.map(g => ids.includes(g.id) ? moved.shift() : g);
  keep();
}

// The goal whose details are open.
let shown;

function showHours() {
  const goal = goalOf(shown);
  $("d-state").value = stateOf(goal);
  $("d-hours").replaceChildren(...hoursPanel(goal));
}

function openDetails(id) {
  shown = id;
  $("d-name").value = goalOf(id).name;
  showHours();
  $("details").showModal();
}

// A change of state takes effect at once.
$("d-state").onchange = () => setState(shown, $("d-state").value);
$("e-close").onclick = () => $("details").close();
$("detail-form").onsubmit = () => change(shown, g => ({ ...g, name: $("d-name").value.trim() }));

function render() {
  if (!goalOf(current) || goalOf(current).met) current = goals.find(g => !g.met)?.id;
  const top = $("week").querySelector(".scroll")?.scrollTop ?? 8 * HOUR;
  $("week").replaceChildren(weekGrid());
  $("week").querySelector(".scroll").scrollTop = top;
  $("goal-list").replaceChildren(...goals.filter(g => !g.met).map(card));
  if ($("details").open && goalOf(shown)) showHours();
  $("done-list").replaceChildren(...goals.filter(g => g.met).map(card));
  $("finished").hidden = !goals.some(g => g.met);
  $("how").textContent = current
    ? `Drag on the calendar to give hours to “${goalOf(current).name}” (on a touchscreen, tap). Drag a block to move it, or its edge to resize it.`
    : "Create a goal, then give it hours on the calendar.";
}

$("new-goal").onsubmit = event => {
  event.preventDefault();
  const colour = COLOURS.find(c => !goals.some(g => !g.met && g.colour === c)) ?? COLOURS[goals.length % COLOURS.length];
  const goal = { id: crypto.randomUUID(), name: $("goal-name").value.trim(), colour, met: false, inactive: true, slots: [] };
  goals.push(goal);
  current = goal.id;
  $("goal-name").value = "";
  save();
};

addEventListener("store", event => { if (event.detail === "goals") { goals = load(); render(); } });
render();
