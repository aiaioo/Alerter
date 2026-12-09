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

// Asks in place of a list row's contents before the row is removed. Cancel has the focus.
function askBeforeRemoving(row, question, remove) {
  const kept = [...row.childNodes];
  const cancel = button("Cancel", () => row.replaceChildren(...kept));
  row.replaceChildren(element("span", { className: "confirm", role: "alert" },
    element("span", { textContent: question }), button("Remove", remove, { className: "danger" }), cancel));
  cancel.focus();
}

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
  const today = dayKey(new Date());
  goals = goals.map(g => track(g, today));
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
  // A drag may begin on the block of a goal above or below this one, as their
  // hours may overlap; without a drag, that press picks the block's goal instead.
  const over = event.target.closest(".block");
  if (event.button !== 0 || !goal || goal.met || (over && !over.classList.contains("other"))) return;
  const used = blocking(goals, goal.id);
  const anchor = minutesAt(column, event.clientY);
  if (event.pointerType !== "mouse") {
    if (over) return;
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
  if (!over) column.append(ghost);
  follow(e => {
    if (over && !ghost.isConnected) {
      if (Math.abs(e.clientY - event.clientY) < 6) return;
      column.append(ghost);
    }
    slot = drawn(used, day, anchor, minutesAt(column, e.clientY));
    show();
  }, ok => {
    if (over && !ghost.isConnected) return;
    if (ok) addHours(goal.id, slot);
    else render();
  });
}

// Moves a slot, even to another day, or drags one of its edges. It never goes
// where another slot is: it stays at the last place that was free.
function startMoving(event, node, goal, old, edge) {
  event.preventDefault();
  event.stopPropagation();
  const used = blocking(goals, goal.id).filter(s => s.slot !== old);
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

function block({ item: { goal, slot }, lane, of }) {
  const mine = goal.id === current;
  const times = `${clock(slot.start)} to ${clock(slot.end)}`;
  const node = element("div", { className: mine ? "block" : "block other", title: `${goal.name}, ${times}` },
    element("span", { textContent: goal.name }), element("small", { textContent: times }));
  node.style.setProperty("--c", goal.colour);
  place(node, slot);
  if (of > 1) Object.assign(node.style, { left: `calc(${lane / of * 100}% + 1px)`, right: "auto", width: `calc(${100 / of}% - 4px)` });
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
  // A block is too small to ask in, so the browser's own question is used.
  node.append(button("✕", () => { if (confirm(`Remove ${DAYS[slot.day]} ${times} from ${goal.name}?`)) change(goal.id, g => ({ ...g, slots: g.slots.filter(s => s !== slot) })); },
    { ariaLabel: `Remove ${DAYS[slot.day]} ${times} from ${goal.name}` }));
  return node;
}

// A line across a day at the wake-up or bed time, which clicks pass through.
function lineNode(line, hour) {
  const node = element("div", { className: `life-line ${line.kind}`, title: line.label }, element("span", { textContent: line.label }));
  node.style.top = `${line.at / 60 * hour * HOUR}px`;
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
    column.append(...routineLines(store.get("routine")).map(line => lineNode(line, 1)));
    column.append(...beside(used.filter(s => s.day === day)).map(block));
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
    const row = element("li", {}, element("span", { textContent: times }),
      button("✕", () => askBeforeRemoving(row, `Remove ${times}?`, () => change(goal.id, g => ({ ...g, slots: g.slots.filter(s => s !== slot) }))),
        { title: "Remove", ariaLabel: `Remove ${times} from ${goal.name}` }));
    return row;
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
    const clash = blocking(goals, goal.id).find(other => other.goal.id !== goal.id && clashes(slot, other));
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
  const rows = links.map(url => {
    const row = element("li", {},
      element("a", { href: url, textContent: resourceLabel(url), target: "_blank", rel: "noopener noreferrer" }),
      button("✕", () => askBeforeRemoving(row, `Remove ${resourceLabel(url)}?`, () => change(goal.id, g => ({ ...g, [key]: g[key].filter(v => v !== url) }))),
        { title: "Remove", ariaLabel: `Remove ${resourceLabel(url)} from ${goal.name}` }));
    return row;
  });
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

// The link and sub-goal sections that are expanded.
const showingSections = new Set();

function linksSection(goal, kind) {
  const id = `${goal.id} ${kind.key}`;
  const section = element("details", { open: showingSections.has(id) },
    element("summary", { textContent: kind.title }), ...linksPanel(goal, kind));
  section.ontoggle = () => showingSections[section.open ? "add" : "delete"](id);
  return section;
}

// Ticks mark which other goals are this one's sub-goals.
function subgoalsPanel(goal) {
  const rows = subgoalChoices(goals, goal).map(other => {
    const box = element("input", { type: "checkbox", checked: !!goal.subgoals?.includes(other.id) });
    box.onchange = () => {
      if (box.checked) change(goal.id, g => ({ ...g, subgoals: [...(g.subgoals || []), other.id] }));
      else {
        goals = detach(goals, goal.id, other.id);
        save();
      }
      // Redrawing replaced the box, so put the keyboard back on its successor.
      document.querySelector(`[data-subgoal="${goal.id} ${other.id}"]`)?.focus();
    };
    box.dataset.subgoal = `${goal.id} ${other.id}`;
    return element("li", {}, element("label", {}, box, element("span", { textContent: other.name })));
  });
  return element("ul", { className: "items hour-list subgoal-list" },
    ...(rows.length ? rows : [element("li", { className: "muted", textContent: "No other goals to add" })]));
}

function subgoalsSection(goal) {
  const id = `${goal.id} subgoals`;
  const section = element("details", { open: showingSections.has(id) }, element("summary", { textContent: "Sub-goals" }), subgoalsPanel(goal));
  section.ontoggle = () => showingSections[section.open ? "add" : "delete"](id);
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

// A deleted goal's sub-goals move up to the goals it was under, so that their
// hours may still overlap.
function deleteGoal(goal) {
  goals = goals.filter(g => g !== goal).map(g => g.subgoals?.includes(goal.id)
    ? { ...g, subgoals: [...new Set([...g.subgoals.filter(v => v !== goal.id), ...(goal.subgoals || [])])] } : g);
}

// Chooses what kind of goal it is.
function typeSelect(goal) {
  const select = element("select", { ariaLabel: `Type of ${goal.name}`, className: "type-select" },
    ...GOAL_TYPES.map(t => new Option(t, t, false, t === typeOf(goal))));
  select.onchange = () => change(goal.id, g => ({ ...g, type: select.value }));
  // Pressing it must not pick or drag the card.
  select.onpointerdown = event => event.stopPropagation();
  return select;
}

// Whether the goal needs travel before and after its hours, and how long each takes.
function travelForm(goal) {
  const rows = [["before", "Travel before", "travelBefore"], ["after", "Travel after", "travelAfter"]].map(([, label, key]) => {
    const on = element("input", { type: "checkbox", checked: !!goal[key] });
    const minutes = element("input", { type: "number", min: 1, max: 600, step: 1, value: goal[key] || 30, hidden: !goal[key], ariaLabel: `${label}, minutes` });
    on.onchange = () => {
      minutes.hidden = !on.checked;
      change(goal.id, g => ({ ...g, [key]: on.checked ? Number(minutes.value) || 30 : null }));
    };
    minutes.onchange = () => change(goal.id, g => ({ ...g, [key]: Math.max(1, Number(minutes.value) || 30) }));
    return element("label", {}, element("span", {}, on, ` ${label}`), element("span", {}, minutes, minutes.hidden ? "" : " minutes"));
  });
  return element("div", { className: "slot-form" },
    element("p", { className: "muted", textContent: "If the goal's hours are somewhere you have to travel to, the alarm warns you earlier to leave in time." }), ...rows);
}

// The estimate and time to finish by, as a line for the card and details.
const finishLine = goal => element("span", { className: isLate(goal, new Date()) ? "late" : "muted", textContent: finishText(goal, new Date()) });

// How long the goal should take, and when to finish it by. All are optional.
function finishForm(goal) {
  const estimate = element("input", { type: "number", min: 0.25, step: 0.25, value: goal.estimate ?? "" });
  const due = element("input", { type: "date", value: goal.due ?? "" });
  const dueTime = element("input", { type: "time", value: goal.dueTime ?? "" });
  const buffer = element("input", { type: "number", min: 0, max: 3650, step: 1, value: goal.buffer ?? "" });
  const form = element("form", { className: "slot-form" }, element("label", {}, "Estimated hours ", estimate),
    element("label", {}, "Day ", due), element("label", {}, "Time (optional) ", dueTime),
    element("label", {}, "Buffer for fixing and checking (days) ", buffer),
    element("button", { className: "primary", textContent: "Save" }));
  form.oninput = () => due.setCustomValidity("");
  form.onsubmit = event => {
    event.preventDefault();
    due.setCustomValidity(dueTime.value && !due.value ? "Pick the day to finish by, or clear the time." : "");
    if (!form.reportValidity()) return;
    change(goal.id, g => ({ ...g, estimate: Number(estimate.value) || null, due: due.value || null, dueTime: dueTime.value || null,
      buffer: Number(buffer.value) || null }));
  };
  return form;
}

// How many days the goal has been active, and the periods, newest first.
function activityPanel(goal) {
  const count = daysActive(goal, dayKey(new Date()));
  const say = day => new Date(`${day}T00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
  const rows = [...(goal.activity || [])].reverse().map(p => element("li", {},
    element("span", { textContent: p.to === p.from ? say(p.from) : `${say(p.from)} to ${p.to ? say(p.to) : "now"}` })));
  return [element("p", { className: "muted", textContent: count ? `Active on ${count} day${count === 1 ? "" : "s"}` : "Not active yet" }),
    element("ul", { className: "items hour-list" }, ...rows)];
}

// The goal's initial on its colour, or a tick once it is met.
const pictureOf = goal => element("span", { className: "thumb", ariaHidden: "true" },
  element("span", { className: "letter", textContent: goal.met ? "✓" : [...goal.name][0].toUpperCase() }));

// Asks before a goal is deleted.
const confirmDelete = goal => element("span", { className: "confirm", role: "alert" },
  element("span", { textContent: "Delete this goal and its hours?" }),
  button("Delete", () => { deleteGoal(goal); save(); }, { className: "danger" }),
  button("Cancel", () => { doomed = null; render(); }));

function card(goal) {
  const item = element("li", { className: `item goal${goal.id === current ? " current" : ""}` });
  item.dataset.id = goal.id;
  item.style.setProperty("--c", goal.colour);
  const grip = gripFor(item, goal.name, keepOrder);
  item.onpointerdown = event => startDrag(item, event, keepOrder);
  item.onclick = event => { if (!goal.met && !event.target.closest("button, details, .confirm")) pick(goal.id); };
  const picture = pictureOf(goal);
  const name = button(goal.name, () => { if (!goal.met) pick(goal.id); }, { className: "name" });
  if (!goal.met) name.setAttribute("aria-pressed", goal.id === current);
  const meta = element("span", { className: "muted", textContent: total(goal) });
  const type = goal.met ? element("span", { className: "muted", textContent: typeOf(goal) }) : typeSelect(goal);
  const details = button("Details", () => { location.hash = goal.id; }, { className: "more" });
  const remove = button("✕", () => { doomed = goal.id; render(); }, { className: "close", title: "Delete", ariaLabel: `Delete ${goal.name}` });
  item.append(picture, name, element("div", { className: "row" }, meta, details), type,
    ...(finishText(goal, new Date()) ? [finishLine(goal)] : []),
    element("span", { className: "notch left" }, grip), element("span", { className: "notch right" }, remove),
    stateBand(goal));
  if (!goal.met) item.append(hoursSection(goal), ...LINKS.map(kind => linksSection(goal, kind)), subgoalsSection(goal));
  // On a goal's own page, it asks there.
  if (doomed === goal.id && !shown()) item.append(confirmDelete(goal));
  return item;
}

// Saves the order the cards of one list are now in; the others stay put.
function keepOrder(list) {
  const ids = [...list.children].map(node => node.dataset.id);
  const moved = ids.map(goalOf);
  goals = goals.map(g => ids.includes(g.id) ? moved.shift() : g);
  keep();
}

// The goal whose page is open is named after the "#" in the address, so that the
// browser's Back button returns to all the goals.
const shown = () => goalOf(location.hash.slice(1));

// Everything about one goal, a card for each part.
function showGoal(goal) {
  const name = $("d-name");
  // Redrawing must not wipe out a name being typed.
  if (name.dataset.id !== goal.id || name.defaultValue !== goal.name) {
    name.dataset.id = goal.id;
    name.value = name.defaultValue = goal.name;
  }
  $("d-picture").replaceChildren(pictureOf(goal));
  $("d-picture").parentElement.style.setProperty("--c", goal.colour);
  $("d-total").replaceChildren(total(goal), element("br"), finishLine(goal));
  $("d-state").replaceChildren(stateBand(goal));
  $("d-delete").replaceChildren(doomed === goal.id ? confirmDelete(goal)
    : button("Delete goal", () => { doomed = goal.id; render(); }));
  const panel = (title, ...children) => element("section", { className: "card" }, element("h2", { textContent: title }), ...children);
  $("d-panels").replaceChildren(panel("Type", typeSelect(goal)), panel("Finish by", finishForm(goal)), panel("Travel", travelForm(goal)), panel("Hours each week", ...hoursPanel(goal)),
    ...(goal.met ? [] : [panel("Sub-goals", subgoalsPanel(goal)), ...LINKS.map(kind => panel(kind.title, ...linksPanel(goal, kind)))]),
    panel("Days active", ...activityPanel(goal)));
}

$("detail-form").onsubmit = event => {
  event.preventDefault();
  change(shown().id, g => ({ ...g, name: $("d-name").value.trim() }));
};
addEventListener("hashchange", () => { render(); scrollTo(0, 0); });

// ---- Daily routine ----

let routine = routineOf(store.get("routine"));
function saveRoutine(render = false) {
  store.set("routine", routine);
  if (render) drawRoutine();
  else $("week").replaceChildren(weekGrid());
}

// A choice of sound, with a button to hear it.
function soundSelect(label, value, text, set) {
  const select = element("select", { ariaLabel: label }, ...SOUNDS.map(([v, name]) => new Option(name, v, false, v === value)));
  select.onchange = () => set(select.value);
  const hear = button("Hear", () => playAlarm(select.value, text), { ariaLabel: `Hear ${label}` });
  return element("span", { className: "sound" }, select, hear);
}

function timeInput(label, value, set) {
  const input = element("input", { type: "time", value, required: true, ariaLabel: label });
  input.onchange = () => { if (input.value) set(input.value); };
  return input;
}

function drawRoutine() {
  routine = routineOf(store.get("routine") ?? routine);
  const row = (label, ...parts) => element("div", { className: "routine-row" }, element("span", { textContent: label }), ...parts);
  const on = element("input", { type: "checkbox", checked: routine.enabled });
  on.onchange = () => { routine.enabled = on.checked; if (on.checked) askForNotifications(); saveRoutine(true); };
  const stages = routine.stages.map((stage, i) => {
    const name = element("input", { value: stage.name, required: true, ariaLabel: `Stage ${i + 1} name` });
    name.onchange = () => { routine.stages[i].name = name.value.trim() || stage.name; saveRoutine(true); };
    const minutes = element("input", { type: "number", min: 1, max: 240, value: stage.minutes, ariaLabel: `Stage ${i + 1} minutes` });
    minutes.onchange = () => { routine.stages[i].minutes = Math.max(1, Number(minutes.value) || 1); saveRoutine(true); };
    const say = element("input", { value: stage.say || "", placeholder: "What to say (optional)", ariaLabel: `What ${stage.name} says` });
    say.onchange = () => { routine.stages[i].say = say.value.trim() || undefined; saveRoutine(true); };
    return element("li", { className: "stage" }, name, minutes, " min",
      soundSelect(`sound for ${stage.name}`, stage.sound, stageText(stage), v => { routine.stages[i].sound = v; saveRoutine(); }), say,
      button("✕", () => { routine.stages.splice(i, 1); saveRoutine(true); }, { title: "Remove", ariaLabel: `Remove ${stage.name}` }));
  });
  const addStage = button("Add a stage", () => { routine.stages.push({ name: "New stage", minutes: 10, sound: "voice" }); saveRoutine(true); });
  const warn = element("input", { type: "number", min: 0, max: 180, value: routine.warnMinutes, ariaLabel: "Minutes of warning before a goal" });
  warn.onchange = () => { routine.warnMinutes = Math.max(0, Number(warn.value) || 0); saveRoutine(); };
  $("routine").replaceChildren(
    element("h2", { textContent: "Daily routine" }),
    element("p", { className: "muted", textContent: "Wake and bed times are drawn as lines on the calendars. Alarms sound while any page of this site is open, and never during a meeting." }),
    element("label", { className: "routine-row" }, element("span", {}, on, " Sound alarms")),
    row("Wake up", timeInput("Wake up time", routine.wake, v => { routine.wake = v; saveRoutine(true); }),
      soundSelect("wake-up sound", routine.wakeSound, `It's ${spokenTime(routine.wake)}. Wake up!`, v => { routine.wakeSound = v; saveRoutine(); })),
    element("h3", { textContent: `Getting ready: ${readyMinutes(routine)} minutes after waking` }),
    element("ul", { className: "items stages" }, ...stages), addStage,
    row("Go to bed", timeInput("Bed time", routine.bed, v => { routine.bed = v; saveRoutine(true); }),
      soundSelect("bed-time sound", routine.bedSound, "Time to go to bed", v => { routine.bedSound = v; saveRoutine(); })),
    row("Warn before a goal", element("span", {}, warn, " min"), soundSelect("warning sound", routine.warnSound, "Your goal starts in 10 minutes", v => { routine.warnSound = v; saveRoutine(); })));
}

// How far down the week is scrolled, kept while a goal's page hides it.
let weekTop = 8 * HOUR;

function render() {
  if (!goalOf(current) || goalOf(current).met) current = goals.find(g => !g.met)?.id;
  if (!$("overview").hidden) weekTop = $("week").querySelector(".scroll")?.scrollTop ?? weekTop;
  const goal = shown();
  $("overview").hidden = !!goal;
  $("goal-page").hidden = !goal;
  if (goal) showGoal(goal);
  $("week").replaceChildren(weekGrid());
  $("week").querySelector(".scroll").scrollTop = weekTop;
  $("goal-list").replaceChildren(...goals.filter(g => !g.met).map(card));
  $("done-list").replaceChildren(...goals.filter(g => g.met).map(card));
  $("finished").hidden = !goals.some(g => g.met);
  $("how").textContent = current
    ? `Drag on the calendar to give hours to “${goalOf(current).name}” (on a touchscreen, tap). Drag a block to move it, or its edge to resize it.`
    : "Create a goal, then give it hours on the calendar.";
}

$("new-goal").onsubmit = event => {
  event.preventDefault();
  const colour = COLOURS.find(c => !goals.some(g => !g.met && g.colour === c)) ?? COLOURS[goals.length % COLOURS.length];
  const goal = { id: crypto.randomUUID(), name: $("goal-name").value.trim(), colour, type: "Work", met: false, inactive: true, slots: [] };
  goals.push(goal);
  current = goal.id;
  $("goal-name").value = "";
  save();
};

addEventListener("store", event => {
  if (event.detail === "goals") { goals = load(); render(); }
  if (event.detail === "routine") { drawRoutine(); $("week").replaceChildren(weekGrid()); }
});
drawRoutine();
render();
// Goals already active when tracking began are counted from the first visit.
if (goals.some(g => track(g, dayKey(new Date())) !== g)) save();
