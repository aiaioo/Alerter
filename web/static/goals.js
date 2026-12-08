// The Goals page: each goal's hours on a week that repeats until the goal is met.
// Kept in this browser's localStorage. The slot rules are in goals-core.js.

const $ = id => document.getElementById(id);
const STORE = "minclutter-goals";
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
  try { return JSON.parse(localStorage.getItem(STORE)) || []; } catch { return []; }
}
let goals = load();
let current = goals.find(g => !g.met)?.id;
// The goal whose deletion is being confirmed.
let doomed;

const clock = m => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const goalOf = id => goals.find(g => g.id === id);

function save() {
  localStorage.setItem(STORE, JSON.stringify(goals));
  render();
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
}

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
      if (slot) change(goal.id, g => ({ ...g, slots: join(g.slots, slot) }));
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
  }, ok => ok ? change(goal.id, g => ({ ...g, slots: join(g.slots, slot) })) : render());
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

function card(goal) {
  const item = element("li", { className: `item goal${goal.id === current ? " current" : ""}` });
  item.style.setProperty("--c", goal.colour);
  const name = button("", () => pick(goal.id), { className: "pick" });
  name.setAttribute("aria-pressed", goal.id === current);
  name.append(element("strong", { textContent: goal.name }),
    element("small", { textContent: goal.met ? "Met" : total(goal) }),
    ...(goal.met ? [] : goal.slots.map(s => element("small", { textContent: `${DAYS[s.day]} ${clock(s.start)} to ${clock(s.end)}` }))));
  const met = button(goal.met ? "Take up again" : "Mark as met", () => {
    current = goal.met ? goal.id : goals.find(g => !g.met && g.id !== goal.id)?.id;
    change(goal.id, g => g.met ? reopened(goals, g) : { ...g, met: true });
  });
  const actions = element("div", { className: "actions" }, met, button("Delete", () => { doomed = goal.id; render(); }));
  item.append(name, actions);
  if (doomed === goal.id) {
    item.append(element("span", { className: "confirm", role: "alert" }, element("span", { textContent: "Delete this goal and its hours?" }),
      button("Delete", () => { goals = goals.filter(g => g !== goal); save(); }, { className: "danger" }),
      button("Cancel", () => { doomed = null; render(); })));
  }
  return item;
}

function render() {
  if (!goalOf(current) || goalOf(current).met) current = goals.find(g => !g.met)?.id;
  const top = $("week").querySelector(".scroll")?.scrollTop ?? 8 * HOUR;
  $("week").replaceChildren(weekGrid());
  $("week").querySelector(".scroll").scrollTop = top;
  $("goal-list").replaceChildren(...[...goals.filter(g => !g.met), ...goals.filter(g => g.met)].map(card));
  $("how").textContent = current
    ? `Drag on the calendar to give hours to “${goalOf(current).name}” (on a touchscreen, tap). Drag a block to move it, or its edge to resize it.`
    : "Create a goal, then give it hours on the calendar.";
  $("exact").hidden = !current;
}

$("new-goal").onsubmit = event => {
  event.preventDefault();
  const colour = COLOURS.find(c => !goals.some(g => !g.met && g.colour === c)) ?? COLOURS[goals.length % COLOURS.length];
  const goal = { id: crypto.randomUUID(), name: $("goal-name").value.trim(), colour, met: false, slots: [] };
  goals.push(goal);
  current = goal.id;
  $("goal-name").value = "";
  save();
};

$("slot-day").append(...WEEK.map(day => new Option(DAYS[day], day)));
$("slot-form").oninput = () => $("slot-end").setCustomValidity("");
$("slot-form").onsubmit = event => {
  event.preventDefault();
  const minutes = id => Number($(id).value.slice(0, 2)) * 60 + Number($(id).value.slice(3));
  const slot = { day: Number($("slot-day").value), start: minutes("slot-start"), end: minutes("slot-end") || 1440 };
  const clash = taken(goals).find(other => other.goal.id !== current && clashes(slot, other));
  $("slot-end").setCustomValidity(slot.end <= slot.start ? "End after the start."
    : clash ? `These hours overlap “${clash.goal.name}”.` : "");
  if ($("slot-end").reportValidity()) change(current, g => ({ ...g, slots: join(g.slots, slot) }));
};

addEventListener("storage", event => { if (event.key === STORE) { goals = load(); render(); } });
render();
