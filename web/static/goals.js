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

// Whether the calendar shown is next week's rather than this week's. Next week is a copy of this
// week's until it is first changed, and then a calendar of its own (weeks-core.js). The goals
// themselves (names, links, state) are the same for both; only their hours differ.
let viewNext = false;
const nextWeekDoc = () => { const n = store.get(NEXT_KEY); return hasNextWeek(n) && n.week === nextMondayOf(keyOf(new Date())) ? n : null; };

function load() {
  const saved = store.get("goals") || [];
  const next = viewNext ? nextWeekDoc() : null;
  return next ? withNextWeek(saved, next) : saved;
}
let goals = load();
let current = goals.find(g => !g.met)?.id;
// The goal whose deletion is being confirmed.
let doomed;
// Paint mode: the pointer is a brush with the current goal's paint, or an eraser.
let painting = true;
let erasing = false;

const clock = m => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const goalOf = id => goals.find(g => g.id === id);

// The goals' states as they were when last looked at, to tell what changed (goals-core.js).
const snapshot = list => list.map(({ id, name, met, inactive }) => ({ id, name, met: !!met, inactive: !!inactive }));
let known = snapshot(goals);

// Changes of state, to be told to the server: kept until they have been, so that none is lost.
const PENDING_EVENTS = "goal-events-pending";
async function sendEvents(events = []) {
  let queue = [];
  try { queue = [...JSON.parse(localStorage.getItem(PENDING_EVENTS) || "[]"), ...events]; } catch {}
  try { localStorage.setItem(PENDING_EVENTS, JSON.stringify(queue)); } catch {}
  if (!queue.length) return;
  try {
    const reply = await fetch("/api/goal-events", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ events: queue.slice(0, 100) }) });
    if (reply.ok) { try { localStorage.setItem(PENDING_EVENTS, JSON.stringify(queue.slice(100))); } catch {} if (queue.length > 100) sendEvents(); }
  } catch {}
}

function save() {
  const sent = keep();
  render();
  return sent;
}

// Saves, then tells the extension, which enforces any limits on a goal's hours.
function keep() {
  const today = dayKey(new Date());
  goals = goals.map(g => track(g, today));
  // When a goal is made, activated, completed, made inactive or deleted, the time is kept.
  sendEvents(stateChanges(known, goals));
  known = snapshot(goals);
  // Next week's hours are kept apart: this week's goals keep this week's hours.
  const saved = store.get("goals") || [];
  const mine = viewNext ? goals.map(g => ({ ...g, slots: saved.find(s => s.id === g.id)?.slots ?? [] })) : goals;
  keepHistory(today, mine);
  // A change to a day's hours is logged, so that changes made on the day itself can be told.
  const week = viewNext ? nextMondayOf(today) : mondayOf(today);
  const was = Object.fromEntries(goals.map(g => [g.id, viewNext ? nextWeekDoc()?.slots?.[g.id] ?? saved.find(s => s.id === g.id)?.slots : saved.find(s => s.id === g.id)?.slots]));
  const edit = goalEdit(was, Object.fromEntries(goals.map(g => [g.id, g.slots])), week);
  if (edit) store.set("goal-edits", { edits: [...(store.get("goal-edits")?.edits || []), edit].slice(-EDIT_LOG) });
  // Next week has a calendar of its own from the first time its hours are changed.
  if (viewNext && (nextWeekDoc() || goals.some((g, i) => JSON.stringify(g.slots) !== JSON.stringify(mine[i].slots)))) {
    store.set(NEXT_KEY, nextWeekOf(goals, keyOf(new Date())));
  }
  const sent = store.set("goals", mine);
  sent.then(() => window.postMessage({ from: "minclutter-page", type: "goals" }, location.origin));
  return sent;
}

// Goals deleted since the history was last brought up to date.
const removed = [];

// Brings the history of the week's calendar up to date. Deleted goals stay in it
// only if they were ever given hours in a saved week.
function keepHistory(today, mine = goals) {
  const before = store.get(HISTORY_KEY);
  let history = before;
  for (const goal of removed.splice(0)) history = forget(history, goal, today);
  history = advance(history, mine, new Date());
  if (history !== before) store.set(HISTORY_KEY, history);
}

function change(id, edit) {
  goals = goals.map(g => g.id === id ? edit(g) : g);
  return save();
}

function pick(id) {
  current = id;
  erasing = false;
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

// Paint mode: sweeping over the calendar paints or erases whole cells of three
// hours. It is shown as it goes and saved when the pointer is let go.
function startPainting(event) {
  const goal = goalOf(current);
  if (event.button !== 0 || (!erasing && (!goal || goal.met))) return;
  event.preventDefault();
  const before = goals;
  let last = "";
  const stroke = e => {
    const column = document.elementFromPoint(e.clientX, e.clientY)?.closest("#week .times");
    if (!column) return;
    const day = Number(column.dataset.day);
    const cell = cellOf(minutesAt(column, e.clientY));
    if (`${day} ${cell}` === last) return;
    last = `${day} ${cell}`;
    goals = erasing ? erase(goals, day, cell) : paint(goals, goal.id, day, cell);
    redrawWeek();
  };
  stroke(event);
  follow(stroke, ok => {
    if (ok) save();
    else { goals = before; render(); }
  });
}

// Redraws the week alone, keeping how far it is scrolled.
function redrawWeek() {
  const top = $("week").querySelector(".scroll")?.scrollTop ?? weekTop;
  $("week").replaceChildren(weekGrid());
  $("week").querySelector(".scroll").scrollTop = top;
}

// Calendar mode or paint mode, and in paint mode the brush's goals and the eraser.
function modeBar() {
  const modes = [[true, "Paint"], [false, "Adjust"]].map(([on, label]) => {
    const b = button(label, () => { painting = on; render(); });
    b.setAttribute("aria-pressed", painting === on);
    return b;
  });
  $("modes").replaceChildren(...modes);
  // Every goal not completed can be painted with, so that a new one is here at once; painting
  // with one that is not active makes it active.
  const swatches = goals.filter(g => !g.met).map(g => {
    const b = button(g.name, () => pick(g.id), { className: `swatch${g.inactive ? " inactive" : ""}`,
      title: g.inactive ? `Paint with ${g.name} (not active yet: painting makes it active)` : `Paint with ${g.name}` });
    b.style.setProperty("--c", g.colour);
    b.classList.toggle("viewable", viewableToday(g));
    if (viewableToday(g)) b.title += " (its content is viewable today)";
    b.setAttribute("aria-pressed", !erasing && g.id === current);
    return b;
  });
  const eraser = button("Eraser", () => { erasing = true; render(); }, { className: "swatch eraser" });
  eraser.setAttribute("aria-pressed", erasing);
  $("palette").hidden = !painting;
  $("palette").replaceChildren(...swatches, eraser);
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

// A shaded stretch of a day for travel or getting ready, which clicks pass through.
function bandNode(band, className) {
  const node = element("div", { className, title: band.label }, element("span", { textContent: band.label }));
  node.style.top = `${band.start / 60 * HOUR}px`;
  node.style.height = `${(band.end - band.start) / 60 * HOUR - 1}px`;
  if (band.goal) node.style.setProperty("--c", band.goal.colour);
  return node;
}

function weekGrid() {
  const head = element("div", { className: "line head" }, element("span", { className: "hours" }));
  const hours = element("div", { className: "hours" });
  for (let h = 0; h < 24; h++) hours.append(element("span", { textContent: clock(h * 60), style: `height:${HOUR}px` }));
  const body = element("div", { className: "line" }, hours);
  const used = taken(goals);
  for (const day of WEEK) {
    // The day and its date, as on the Plan page, in the week shown: this week's, or next week's.
    const key = addDays(addDays(mondayOf(keyOf(new Date())), viewNext ? 7 : 0), WEEK.indexOf(day));
    head.append(element("span", { className: `col${key === keyOf(new Date()) ? " is-today" : ""}`,
      textContent: dateOf(key).toLocaleDateString(undefined, { weekday: "short", day: "numeric" }),
      title: dateOf(key).toLocaleDateString(undefined, { dateStyle: "full" }) }));
    const column = element("div", { className: "col times" });
    column.dataset.day = day;
    for (let h = 0; h < 24; h++) column.append(element("div", { className: "slot", style: `height:${HOUR}px` }));
    const band = routineBand(store.get("routine"), day);
    // Under the blocks, so that hours can still be drawn and moved over them.
    if (band) column.append(bandNode(band, "routine-hours"));
    column.append(...travelBands(goals.filter(isActive), day).map(b => bandNode(b, "travel-hours")));
    column.append(...routineLines(store.get("routine"), day).map(line => lineNode(line, 1)));
    column.append(...beside(used.filter(s => s.day === day)).map(block));
    column.onpointerdown = event => painting ? startPainting(event) : startDrawing(event, column, day);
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
  const section = element("details", { open: expanded.has(goal.id) }, element("summary", {}, "Hours", element("span", { className: "muted", textContent: total(goal) })), ...hoursPanel(goal));
  section.ontoggle = () => expanded[section.open ? "add" : "delete"](goal.id);
  return section;
}

// The links a goal lets past every limit: the web resources it needs, which can be videos, channels,
// playlists, video creators' pages, websites or PDF pages. They are saved as "videos", which is all
// they once were. (Websites needed for work were a list of their own, now merged into this one; "Learning resources" is the old name.)
const LINKS = [
  { key: "videos", title: "Web resources needed", noun: "Web resource", type: "text", placeholder: "Video, channel, playlist, creator's page, website, PDF link or folder:Name" },
];

function linksPanel(goal, { key, noun, type, placeholder }) {
  const links = goal[key] || [];
  const rows = links.map(url => {
    // A folder has no page to open.
    const link = folderName(url) ? element("span", { textContent: resourceLabel(url) })
      : element("a", { href: url, textContent: resourceLabel(url), target: "_blank", rel: "noopener noreferrer" });
    if (!folderName(url)) attachPreview(link, url);
    const row = element("li", {}, link,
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
    input.setCustomValidity(resourceLabel(url) ? "" : "Enter a web address. On YouTube, link to a video, playlist or channel.");
    if (!input.reportValidity()) return;
    // Adding a link puts the goal to use, so it becomes active.
    change(goal.id, g => ({ ...reopened(goals, g), [key]: [...new Set([...(g[key] || []), url])] }));
    saveToContent([url]);
  };
  // Pick from what is saved in Content instead of typing the address.
  const pick = element("select", { className: "content-pick", ariaLabel: `Add from Content to ${goal.name}`, hidden: true });
  const fill = () => {
    const have = new Set(goal[key] || []);
    const options = (store.get("queue") || []).filter(item => /^https?:\/\//.test(item.url) && !have.has(item.url));
    pick.replaceChildren(element("option", { value: "", textContent: "Add from Content…" }),
      ...options.map(item => element("option", { value: item.url, textContent: item.title || item.url })));
    pick.hidden = !options.length;
  };
  pick.onchange = () => {
    const url = pick.value;
    if (url) change(goal.id, g => ({ ...reopened(goals, g), [key]: [...new Set([...(g[key] || []), url])] }));
  };
  fill();
  return [element("p", { className: "muted", textContent: "While this goal is active, allowed at any time and not counted in your daily limits. Adding one makes the goal active. A website also allows the pages under it, and a YouTube channel (a creator's page) all its videos." }),
    element("ul", { className: "items hour-list" }, ...rows), pick, form];
}

// A goal's web resources are its content: a link to the Content page with this goal selected.
// (They are added and removed on the goal's own page.)
const contentLink = goal => element("a", { className: "content-link", href: `/queue/?goal=${encodeURIComponent(goal.id)}`,
  textContent: `Web resources (${(goal.videos || []).length}) →`, title: `Show the content of ${goal.name}` });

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
    const row = switchBox(other.name, goal.subgoals?.includes(other.id), (on, box) => {
      if (on) change(goal.id, g => ({ ...g, subgoals: [...(g.subgoals || []), other.id] }));
      else {
        goals = detach(goals, goal.id, other.id);
        save();
      }
      // Redrawing replaced the box, so put the keyboard back on its successor.
      document.querySelector(`[data-subgoal="${goal.id} ${other.id}"]`)?.focus();
    }, { small: false });
    row.querySelector("input").dataset.subgoal = `${goal.id} ${other.id}`;
    row.className = "switch small";
    return element("li", {}, row);
  });
  return element("ul", { className: "items hour-list subgoal-list" },
    ...(rows.length ? rows : [element("li", { className: "muted", textContent: "No other goals to add" })]));
}

// Sits in the Sub-goals header, so pressing it must not fold the section.
function detailsButton(goal) {
  const more = button("Details", () => { location.hash = goal.id; }, { className: "more" });
  more.addEventListener("click", event => { event.preventDefault(); event.stopPropagation(); });
  return more;
}

function subgoalsSection(goal) {
  const id = `${goal.id} subgoals`;
  const section = element("details", { open: showingSections.has(id) }, element("summary", {}, "Sub-goals", detailsButton(goal)), subgoalsPanel(goal));
  section.ontoggle = () => showingSections[section.open ? "add" : "delete"](id);
  return section;
}

const STATES = [["inactive", "Inactive"], ["active", "Active"], ["completed", "Completed"]];
const stateOf = goal => goal.met ? "completed" : goal.inactive ? "inactive" : "active";

// An inactive or completed goal gives its hours back.
function setState(id, state) {
  if (state !== "completed") current = id;
  change(id, g => state === "active" ? reopened(goals, g)
    : { ...g, met: state === "completed", inactive: state === "inactive", metOn: state === "completed" ? dayKey(new Date()) : null });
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
  removed.push(goal);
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
    const minutes = element("input", { type: "number", min: 1, max: 600, step: 1, value: goal[key] || 30, hidden: !goal[key], ariaLabel: `${label}, minutes` });
    const on = switchBox(label, goal[key], checked => {
      minutes.hidden = !checked;
      change(goal.id, g => ({ ...g, [key]: checked ? Number(minutes.value) || 30 : null }));
    });
    minutes.onchange = () => change(goal.id, g => ({ ...g, [key]: Math.max(1, Number(minutes.value) || 30) }));
    return element("div", { className: "travel-row" }, on, element("span", {}, minutes, minutes.hidden ? "" : " minutes"));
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
    element("button", { className: "primary", textContent: "Save" }),
    element("span", { id: "finish-state", role: "status" }));
  form.oninput = () => { due.setCustomValidity(""); $("finish-state").textContent = ""; };
  form.onsubmit = event => {
    event.preventDefault();
    due.setCustomValidity(dueTime.value && !due.value ? "Pick the day to finish by, or clear the time." : "");
    if (!form.reportValidity()) return;
    change(goal.id, g => ({ ...g, estimate: Number(estimate.value) || null, due: due.value || null, dueTime: dueTime.value || null,
      buffer: Number(buffer.value) || null })).then(() => {
      // Found by id, as saving redraws the panel. The store puts up a warning if the save failed.
      const state = $("finish-state");
      if (!state) return;
      const failed = $("store-warning");
      state.textContent = failed ? "Not saved: see the message at the top of the page." : "Saved.";
      if (!failed) state.closest(".card").classList.add("flash-saved");
    });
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
// A goal that has had its content looked at takes the picture of the content it has spent the most time on.
function pictureOf(goal) {
  const initial = element("span", { className: "letter", textContent: goal.met ? "✓" : [...goal.name][0].toUpperCase() });
  const saved = store.get("queue") || [];
  for (const url of byTime(goal, timeSpent())) {
    const item = saved.find(i => i.url === url);
    const found = thumbnail(url, item?.image, item?.title);
    if (found.querySelector("img")) return element("span", { className: "thumb", ariaHidden: "true", title: `Picture of the content with the most time spent on it` },
      ...found.childNodes);
  }
  return element("span", { className: "thumb", ariaHidden: "true" }, initial);
}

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
  item.onclick = event => { if (!goal.met && !event.target.closest("button, details, select, .confirm")) pick(goal.id); };
  const picture = pictureOf(goal);
  // The title opens the goal's own page; a click elsewhere on the card picks the goal.
  const name = button(goal.name, () => { if (!goal.met) current = goal.id; location.hash = goal.id; }, { className: "name", title: `Details of ${goal.name}` });
  const meta = element("span", { className: "muted", textContent: total(goal) });
  const type = goal.met ? element("span", { className: "muted", textContent: typeOf(goal) }) : typeSelect(goal);
  const remove = button("✕", () => { doomed = goal.id; render(); }, { className: "close", title: "Delete", ariaLabel: `Delete ${goal.name}` });
  item.append(picture, name, ...(goal.met ? [element("div", { className: "row" }, meta, detailsButton(goal))] : []), type,
    ...(finishText(goal, new Date()) ? [finishLine(goal)] : []),
    element("span", { className: "notch left" }, grip), element("span", { className: "notch right" }, remove),
    stateBand(goal));
  if (!goal.met) item.append(hoursSection(goal), contentLink(goal), subgoalsSection(goal));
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
  $("d-panels").replaceChildren(panel("Type", typeSelect(goal)),
    ...(goal.met ? [] : LINKS.map(kind => panel(kind.title, ...linksPanel(goal, kind)))),
    panel("Finish by", finishForm(goal)), panel("Travel", travelForm(goal)), panel("Hours each week", ...hoursPanel(goal)),
    ...(goal.met ? [] : [panel("Sub-goals", subgoalsPanel(goal))]),
    panel("Days active", ...activityPanel(goal)));
}

$("detail-form").onsubmit = event => {
  event.preventDefault();
  change(shown().id, g => ({ ...g, name: $("d-name").value.trim() }));
};
// A link to "#create" (from the Content page, say) lands on the form for a new goal.
const toCreate = () => { if (location.hash === "#create") { $("create").scrollIntoView(); $("goal-name").focus(); } };
addEventListener("hashchange", () => { render(); if (location.hash === "#create") toCreate(); else scrollTo(0, 0); });

// How far down the week is scrolled, kept while a goal's page hides it.
let weekTop = 8 * HOUR;

// Which week's calendar is shown: this week's, or next week's.
function weekBar() {
  const mon = mondayOf(keyOf(new Date()));
  const say = key => dateOf(key).toLocaleDateString(undefined, { day: "numeric", month: "short" });
  const choice = (name, start, next) => {
    const b = button(`${name} (${say(start)} to ${say(addDays(start, 6))})`, () => { viewNext = next; goals = load(); render(); });
    b.setAttribute("aria-pressed", viewNext === next);
    return b;
  };
  $("which-week").replaceChildren(choice("This week", mon, false), choice("Next week", addDays(mon, 7), true));
  $("week-note").textContent = viewNext
    ? (nextWeekDoc() ? "Next week has a calendar of its own. When the week begins it becomes this week's."
      : "Next week is a copy of this week's calendar until you change it here, and then it is a calendar of its own.")
    : "The week runs Monday to Sunday. Each week's calendar is saved for good when the week ends.";
}

function render() {
  weekBar();
  if (!goalOf(current) || goalOf(current).met) current = goals.find(g => !g.met)?.id;
  if (!$("overview").hidden) weekTop = $("week").querySelector(".scroll")?.scrollTop ?? weekTop;
  const goal = shown();
  $("overview").hidden = !!goal;
  $("goal-page").hidden = !goal;
  if (goal) showGoal(goal);
  $("week").classList.toggle("painting", painting);
  $("week").replaceChildren(weekGrid());
  $("week").querySelector(".scroll").scrollTop = weekTop;
  modeBar();
  $("goal-list").replaceChildren(...goals.filter(g => !g.met).map(card));
  $("done-list").replaceChildren(...goals.filter(g => g.met).map(card));
  searchGoals();
  $("how").textContent = painting
    ? (erasing ? "Sweep over the calendar to erase hours, three hours at a time."
      : current ? `Sweep over the calendar to paint “${goalOf(current).name}”, three hours at a time. Choose another goal in the palette or on its card.`
      : "Create a goal, then paint its hours on the calendar.")
    : current
    ? `Drag on the calendar to give hours to “${goalOf(current).name}” (on a touchscreen, tap). Drag a block to move it, or its edge to resize it.`
    : "Create a goal, then give it hours on the calendar.";
}

// Shows only the cards whose goal's name or type (Work, Study...) has what is typed in the search box, or whose
// state (active, inactive, completed) begins with it, in any letter case. ("active" must not find the inactive.)
function searchGoals() {
  const wanted = $("goal-search").value.trim().toLowerCase();
  let found = 0, met = 0;
  for (const item of document.querySelectorAll("#goal-list > li, #done-list > li")) {
    const goal = goalOf(item.dataset.id);
    item.hidden = !(stateOf(goal).startsWith(wanted) || [goal.name, typeOf(goal)].some(text => text.toLowerCase().includes(wanted)));
    if (!item.hidden) { found++; if (goal.met) met++; }
  }
  $("finished").hidden = !met;
  $("no-match").hidden = !wanted || found > 0;
}
$("goal-search").oninput = searchGoals;

$("new-goal").onsubmit = event => {
  event.preventDefault();
  $("goal-search").value = ""; // so that the new goal's card is seen
  const colour = COLOURS.find(c => !goals.some(g => !g.met && g.colour === c)) ?? COLOURS[goals.length % COLOURS.length];
  const goal = { id: crypto.randomUUID(), name: $("goal-name").value.trim(), colour, type: "Work", met: false, inactive: true, slots: [] };
  goals.push(goal);
  current = goal.id;
  $("goal-name").value = "";
  save();
};

addEventListener("store", event => {
  if (event.detail === "content-time") render();
  if (event.detail === "goals" || event.detail === NEXT_KEY) { goals = load(); known = snapshot(goals); render(); }
  // The wake and bed lines come from the routine, which is edited on the Shepherd page.
  if (event.detail === "routine") $("week").replaceChildren(weekGrid());
});
sendEvents(); // any that could not be sent before
// Websites needed for work are web resources needed now.
if (goals.some(g => mergeWork(g) !== g)) goals = goals.map(mergeWork);
render();
keepHistory(dayKey(new Date()));
toCreate();
// Goals already active when tracking began are counted from the first visit.
if (goals.some(g => track(g, dayKey(new Date())) !== g || "work" in g)) save();
