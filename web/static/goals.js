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
let painting = false; // it starts in Adjust mode, with the palette of goals folded away until "Paint goals roughly" is clicked
let erasing = false;

const clock = m => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const goalOf = id => goals.find(g => g.id === id);

// The goals' states as they were when last looked at, to tell what changed (goals-core.js).
const snapshot = list => list.map(({ id, name, met, inactive }) => ({ id, name, met: !!met, inactive: !!inactive }));
let known = snapshot(goals);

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

// Calendar mode or paint mode, the eraser, and in paint mode the brush's goals.
function modeBar() {
  const modes = [[true, "Paint goals roughly"], [false, "Adjust"]].map(([on, label]) => {
    const b = button(label, () => { painting = on; render(); }, on ? { className: "paint-glow" } : {});
    b.setAttribute("aria-pressed", painting === on);
    return b;
  });
  // The eraser is a tool, not a goal, so it sits beside the modes; choosing it turns painting on.
  const eraser = button("Eraser", () => { painting = erasing = true; render(); }, { className: "tool", title: "Clear painted time" });
  eraser.setAttribute("aria-pressed", painting && erasing);
  $("modes").replaceChildren(...modes, eraser);
  // Every goal not completed can be painted with, so that a new one is here at once; painting
  // with one that is not active makes it active.
  // Those at risk come first, marked, since they are the ones that need hours on the calendar.
  const paintable = goals.filter(g => !g.met);
  const swatches = [...paintable.filter(isRisky), ...paintable.filter(g => !isRisky(g))].map(g => {
    const b = button(isRisky(g) ? `⚠ ${g.name}` : g.name, () => pick(g.id), { className: `swatch${g.inactive ? " inactive" : ""}${isRisky(g) ? " risky" : ""}`,
      title: g.inactive ? `Paint with ${g.name} (not active yet: painting makes it active)` : `Paint with ${g.name}` });
    if (isRisky(g)) b.title += `. At risk of missing its deadline: ${risks.get(g.id).reasons.join(" ")}`;
    b.style.setProperty("--c", g.colour);
    b.classList.toggle("viewable", viewableToday(g));
    if (viewableToday(g)) b.title += " (its content is viewable today)";
    b.setAttribute("aria-pressed", !erasing && g.id === current);
    return b;
  });
  $("palette").hidden = !painting;
  $("palette").replaceChildren(...swatches);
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
const contentLink = goal => element("a", { className: "content-link", href: `/plan/?goal=${encodeURIComponent(goal.id)}#content`,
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
  // Its tasks and events stay, under no goal.
  const mine = allTasks().filter(t => t.goal === goal.id);
  if (mine.length) store.set("tasks", allTasks().map(t => t.goal === goal.id ? { ...t, goal: undefined } : t));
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
  // On unless turned off: with several stretches in a day, travel is marked only to the first and from the last.
  const once = switchBox("Once a day", goal.travelOnce !== false, checked => change(goal.id, g => ({ ...g, travelOnce: checked })));
  // In a row of its own like the others, with the same space at its right, so that the three switches line up.
  return element("div", { className: "slot-form" },
    element("p", { className: "muted", textContent: "If the goal's hours are somewhere you have to travel to, the alarm warns you earlier to leave in time." }), ...rows,
    element("div", { className: "travel-row" }, once, element("span", {})));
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

// ---- Progress, and the tasks and events under a goal ----
// A task or event is under a goal when its "goal" is the goal's id (set here, or in its details on the Plan page). What is
// done for a goal is seen in those that are done, and in the time logged for it (its "worked": [{ day, minutes }]); the Goal
// Shepherd (routine-core.js) speaks of goals with no progress, no hours, nothing listed, or a day to finish by that is near.

const allTasks = () => (store.get("tasks") || []).map(t => upgrade(t, () => crypto.randomUUID()));
const planAddress = () => $("plan-link").dataset.plan;
const saveTasks = list => store.set("tasks", list);
const todayKey = () => dayKey(new Date());
const routineNow = () => routineOf(store.get("routine"));
// The goal with the time on its web resources counted among the time worked.
const withContent = goal => withContentTime([goal], store.get("content-days"))[0];
const progressOf = goal => goalProgress(withContent(goal), allTasks(), todayKey());
const adviceFor = goal => goal.met || goal.inactive ? null : goalCheckin(withContent(goal), allTasks(), todayKey(), routineNow(), undefined, goals.filter(g => !g.met).map(withContent));

// What a goal needs, in short, for its card: none if it is doing well.
const NEEDS = { due: "Due soon", risk: "At risk", plan: "Not on calendar", empty: "Nothing listed", notime: "No hours", stalled: "No progress" };

// "3 days ago", "yesterday", "today".
const agoText = days => days === 0 ? "today" : days === 1 ? "yesterday" : `${days} days ago`;

// How far along a goal is: in words, the last day something was done, and a bar if it has tasks or an estimate to measure by.
function progressSummary(goal) {
  const p = progressOf(goal);
  const estimateMinutes = Number(goal.estimate) > 0 ? goal.estimate * 60 : 0;
  const bar = p.total ? { value: p.done, max: p.total } : estimateMinutes && p.minutes ? { value: Math.min(p.minutes, estimateMinutes), max: estimateMinutes } : null;
  // With no tasks and no time logged, the line already says that nothing is recorded.
  const last = p.last ? `Last progress ${agoText(dayGap(p.last, todayKey()))}.` : p.total || p.minutes ? "Nothing done for it yet." : "";
  return { p, bar, text: `${progressText(p, goal)} ${p.total && p.minutes ? `${hoursText1(p.minutes)} h logged. ` : ""}${last}`.trim() };
}

// A goal's progress on its card: a line, and a bar; and how far the calendar is towards its target, if it has one.
function progressLine(goal) {
  const { bar, text } = progressSummary(goal);
  const target = targetProgress(goal);
  return element("div", { className: "card-progress" }, element("span", { className: "muted", textContent: text }),
    ...(bar ? [element("progress", { value: bar.value, max: bar.max, ariaLabel: `Progress on ${goal.name}` })] : []),
    ...(target ? [element("span", { className: "muted", textContent: target.text }),
      element("progress", { className: "target-bar", value: target.value, max: target.max, ariaLabel: `Calendar towards the target for ${goal.name}` })] : []));
}

// Whether a goal is being worked on: it is active and has hours on the calendar, or anything has been done for it (a task
// done, time logged, or time on its content).
const workedOn = goal => { const p = progressOf(goal); return p.days.size > 0 || p.done > 0 || (!goal.inactive && goal.slots.some(s => s.end > s.start)); };

// How far along a goal is, a bar and in words, and a way to log time spent on it.
function progressPanel(goal) {
  const { bar, text } = progressSummary(goal);
  const parts = [element("p", { className: "muted", textContent: text })];
  const content = withContent(goal).worked?.length - (goal.worked?.length || 0);
  if (content > 0) parts.push(element("p", { className: "muted", textContent: `Includes time on its web resources, on ${content} day${content === 1 ? "" : "s"}.` }));
  if (bar) parts.push(element("progress", { value: bar.value, max: bar.max, ariaLabel: `Progress on ${goal.name}` }));
  if (goal.met) return parts;
  const minutes = element("input", { type: "number", min: 5, max: 1440, step: 5, value: 30, required: true, ariaLabel: "Add minutes worked now" });
  // Time is logged under today's date.
  const form = element("form", { className: "slot-form" }, element("label", {}, "Add minutes worked now ", minutes),
    element("button", { className: "primary", textContent: "Log time" }));
  form.onsubmit = event => {
    event.preventDefault();
    const now = new Date();
    // With the time it was logged, as the end of the work, to show when in the day it was done.
    const entry = { day: todayKey(), minutes: Math.round(Number(minutes.value)), at: `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}` };
    if (!(entry.minutes > 0)) return;
    change(goal.id, g => ({ ...g, worked: [...(g.worked || []), entry].sort((a, b) => a.day.localeCompare(b.day)).slice(-500) }));
  };
  // The time logged so far, a line for each day with what was done at which time: the minutes logged by hand (with the time they were
  // logged, as the end of the work) and the time on web resources and in terminals, which the app measures.
  const sum = list => { const by = new Map(); for (const w of list || []) by.set(w.day, (by.get(w.day) || 0) + w.minutes); return by; };
  const logged = sum(goal.worked), all = sum(withContent(goal).worked);
  const days = [...all.keys()].sort().reverse().slice(0, 14).map(d => {
    const by = logged.get(d) || 0, rest = all.get(d) - by;
    const when = new Date(`${d}T12:00`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
    const entries = (goal.worked || []).filter(w => w.day === d).map(w => element("li", {},
      element("span", { textContent: `${w.at ? `${w.at}: ` : ""}${w.minutes} min` }),
      button("✕", () => change(goal.id, g => { const list = g.worked || []; const at = list.indexOf(list.find(x => x.day === w.day && x.minutes === w.minutes && x.at === w.at)); return { ...g, worked: list.filter((_, i) => i !== at) }; }),
        { title: "Remove", ariaLabel: `Remove ${w.minutes} minutes${w.at ? ` at ${w.at}` : ""} on ${d}` })));
    if (rest > 0) entries.push(element("li", {}, element("span", { className: "muted", textContent: `${rest} min on web resources and in terminals` })));
    return element("li", { className: "day-log" }, element("strong", { textContent: `${when}: ${all.get(d)} min` }), element("ul", { className: "items hour-list" }, ...entries));
  });
  return [...parts, form, ...(days.length ? [element("p", { className: "muted", textContent: "Time so far, by day" }), element("ul", { className: "items day-logs" }, ...days)] : [])];
}

// When a task or event is, in words.
function taskWhen(task) {
  if (task.repeat === "once" && task.due) return `Finish by ${new Date(`${task.due}T12:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}${task.dueTime ? ` ${task.dueTime}` : ""}`;
  const at = nextOccurrence(task, todayKey());
  const day = at && new Date(`${at.date}T12:00`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
  return task.repeat !== "once" ? `${REPEATS[task.repeat]}${at ? `, next ${day}${at.time ? ` ${at.time}` : ""}` : ""}` : at ? `${at.date < todayKey() ? "Was on" : "On"} ${day}${at.time ? ` ${at.time}` : ""}` : "Not on the calendar";
}

// The tasks and events under a goal, to tick off, take out or open; a way to list them one at a time; and to bring in others.
function tasksPanel(goal) {
  const mine = allTasks().filter(t => t.goal === goal.id);
  const rows = mine.map(task => {
    const once = task.repeat === "once";
    const tick = once ? element("input", { type: "checkbox", checked: !!task.done, ariaLabel: `Done: ${task.title.split("\n")[0]}` }) : null;
    if (tick) tick.onchange = () => { saveTasks(allTasks().map(t => t.id === task.id ? withDone(t, null, null, tick.checked) : t)); render(); };
    return element("li", { className: task.done ? "done" : "" }, ...(tick ? [tick] : []),
      element("a", { href: `${planAddress()}#todo=${encodeURIComponent(task.id)}`, className: "task", draggable: false },
        element("span", { textContent: `${once ? "" : "↻ "}${task.title.split("\n")[0]}` }), element("small", { textContent: taskWhen(task) })),
      button("✕", () => { saveTasks(allTasks().map(t => t.id === task.id ? { ...t, goal: undefined } : t)); render(); },
        { title: "Take out of this goal", ariaLabel: `Take ${task.title.split("\n")[0]} out of ${goal.name}` }));
  });
  const list = element("ul", { className: "items hour-list goal-tasks" }, ...(rows.length ? rows : [element("li", { className: "muted", textContent: "Nothing listed yet" })]));
  if (goal.met) return [list];
  // One at a time: what is the next thing that would take it nearer to done?
  const title = element("input", { id: "t-new", type: "text", maxlength: 200, required: true, pattern: ".*\\S.*", placeholder: mine.length ? "The next task" : "The first task", ariaLabel: `A task for ${goal.name}` });
  const by = element("input", { type: "date", ariaLabel: "Finish by (optional)" });
  const add = element("form", { className: "slot-form" }, element("label", { className: "stacked" }, "A task that would take this goal nearer to done ", title),
    element("label", {}, "Finish by (optional) ", by), element("button", { className: "primary", textContent: "Add task" }));
  add.onsubmit = event => {
    event.preventDefault();
    const text = title.value.trim();
    if (!text) return;
    saveTasks([...allTasks(), { id: crypto.randomUUID(), title: text, repeat: "once", length: 30, due: by.value || null, dueTime: null, done: false, places: [], goal: goal.id }]);
    render();
    $("t-new")?.focus(); // ready for the next one
  };
  // Something already on the list, to bring under this goal.
  const others = byProximity(allTasks().filter(t => !t.goal && !t.done && !t.kind), todayKey()).slice(0, 100);
  const pick = element("select", { ariaLabel: "A task or event to put under this goal" }, new Option("Choose one…", ""), ...others.map(t => new Option(t.title.split("\n")[0].slice(0, 80), t.id)));
  const bring = element("form", { className: "slot-form" }, element("label", { className: "stacked" }, "Or one that is already on your list ", pick), element("button", { textContent: "Put under this goal" }));
  bring.onsubmit = event => {
    event.preventDefault();
    if (!pick.value) return;
    saveTasks(allTasks().map(t => t.id === pick.value ? { ...t, goal: goal.id } : t));
    render();
  };
  return [list, add, ...(others.length ? [bring] : [])];
}

// Putting a goal off: a new day (and time) to finish by, kept with the old one as a slip, so that the Shepherd knows the goal
// has been let slip. It can also say nothing about the goal until a day ("pausedUntil").
const dayText = day => new Date(`${day}T12:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
function putOffPanel(goal) {
  const slips = goal.slips || [];
  const past = slips.length ? element("p", { className: "muted", textContent: `Put off ${slips.length === 1 ? "once" : `${slips.length} times`}.` }) : null;
  const rows = [...slips].reverse().slice(0, 8).map(x => element("li", {}, element("span", {
    textContent: `${dayText(x.on)}: ${x.was ? dayText(x.was) : "no day set"} → ${dayText(x.due)}${x.dueTime ? ` ${x.dueTime}` : ""}` })));
  const resting = goal.pausedUntil > todayKey() ? element("p", { className: "muted" }, `No check-ins on this goal until ${dayText(goal.pausedUntil)}. `,
    button("Resume now", () => change(goal.id, g => ({ ...g, pausedUntil: undefined })))) : null;
  if (goal.met) return [past, ...(rows.length ? [element("ul", { className: "items hour-list" }, ...rows)] : [])].filter(Boolean);
  const due = element("input", { type: "date", min: todayKey(), required: true, value: goal.due && goal.due > todayKey() ? goal.due : "" , ariaLabel: "New day to finish by" });
  const time = element("input", { type: "time", value: goal.dueTime || "", ariaLabel: "New time to finish by (optional)" });
  const rest = element("input", { type: "date", min: todayKey(), ariaLabel: "No check-ins until (optional)" });
  const form = element("form", { className: "slot-form" },
    element("label", {}, "New day to finish by ", due), element("label", {}, "Time (optional) ", time),
    element("label", {}, "No check-ins until (optional) ", rest), element("button", { className: "primary", textContent: "Put off" }));
  form.onsubmit = event => {
    event.preventDefault();
    if (!due.value) return;
    const slip = { on: todayKey(), due: due.value, ...(time.value ? { dueTime: time.value } : {}), ...(goal.due ? { was: goal.due } : {}), ...(goal.dueTime ? { wasTime: goal.dueTime } : {}) };
    change(goal.id, g => ({ ...g, due: due.value, dueTime: time.value || null, slips: [...(g.slips || []), slip].slice(-50), pausedUntil: rest.value || undefined }));
  };
  return [past, resting, ...(rows.length ? [element("ul", { className: "items hour-list" }, ...rows)] : []), form].filter(Boolean);
}

// What the user wants of a goal, such as three times a week or three hours a day, and whether the calendar has it: the Goal
// Shepherd asks for what is missing to be put on the calendar.
const targetProblem = unit => unit === "times" ? "Times must be a whole number, at most 24 a day, 168 a week or 744 a month." : "At most 24 hours a day, 168 a week or 744 a month.";
function targetPanel(goal) {
  const t = goalTarget(goal);
  const amount = element("input", { type: "number", min: 0.25, max: 744, step: 0.25, value: t?.amount ?? 3, required: true, ariaLabel: "How much" });
  const unit = element("select", { ariaLabel: "Times or hours" }, new Option("times", "times", false, (t?.unit ?? "times") === "times"), new Option("hours", "hours", false, t?.unit === "hours"));
  const per = element("select", { ariaLabel: "A day, a week or a month" }, new Option("a week", "week", false, (t?.per ?? "week") === "week"), new Option("a day", "day", false, t?.per === "day"), new Option("a month", "month", false, t?.per === "month"));
  const form = element("form", { className: "slot-form" }, element("label", {}, "I want to do it ", amount, unit, per),
    element("button", { className: "primary", textContent: "Save target" }));
  form.onsubmit = event => {
    event.preventDefault();
    const next = { amount: Number(amount.value), unit: unit.value, per: per.value };
    amount.setCustomValidity(goalTarget({ target: next }) ? "" : targetProblem(next.unit));
    if (!amount.reportValidity()) return;
    change(goal.id, g => ({ ...g, target: next }));
  };
  const gap = t ? goalGap(goal) : null;
  const status = t ? element("p", { className: gap ? "late" : "muted", textContent: gap ?? "Your calendar has what you want." }) : element("p", { className: "muted", textContent: "No target. Say how often, or for how long, you want to work on it, and the Shepherd will ask you to put it on the calendar." });
  return [status, form, ...(t ? [button("Clear target", () => change(goal.id, g => ({ ...g, target: undefined })))] : [])];
}

// The risk of a goal slipping its day to finish by, and how it was worked out (goalRisk in routine-core.js), so that it can be checked.
const risks = new Map();
const isRisky = goal => risks.get(goal.id)?.status === "risk";
const riskHours = minutes => hoursSaid(hoursText1(minutes));
function riskPanel(goal) {
  const r = risks.get(goal.id);
  if (!goal.due) return [element("p", { className: "muted", textContent: "Give the goal a day to finish by (under Finish by) to see whether it may slip." })];
  if (!r) return [element("p", { className: "muted", textContent: "The day to finish by is more than a year off, or the goal is not active, so its risk is not worked out." })];
  if (r.status === "unknown") return [element("p", { className: "muted", textContent: "Give the goal an estimate in hours (under Finish by) to see whether it may slip." })];
  const line = (ok, text) => element("li", { textContent: `${ok ? "✓" : "⚠"} ${text}` });
  const long = [];
  if (r.todo === 0) long.push(element("li", { textContent: "✓ The hours estimated are all logged." }));
  else if (r.days === 0) long.push(line(false, r.reasons[0]));
  else {
    long.push(line(r.planned >= r.todo, `On your calendar: ${riskHours(r.planned)} between now and then (the goal's weekly hours, each week). ${r.planned >= r.todo ? "Enough." : "Not enough."}`));
    long.push(line(r.pace === null || r.pace >= r.todo, r.pace === null ? "At your pace so far: not worked out until the goal has been active for three days."
      : `At your pace so far: ${riskHours(r.pace)} would be done by then. ${r.pace >= r.todo ? "Enough." : "Not enough."}`));
    long.push(line(r.free >= r.todo, `Free waking time: ${riskHours(r.free)} between now and then, after the other goals' hours and timed events. ${r.free >= r.todo ? "Enough." : "Not enough."}`));
  }
  // Why it is at risk, specifically: each check that falls short, with by how much and what would put it right.
  const why = [];
  if (r.status === "risk" && r.todo > 0) {
    const perDay = minutes => riskHours(Math.ceil(minutes / Math.max(1, r.days)));
    if (r.days === 0) why.push(`The day to finish by (${dayText(r.finish)}, two days before ${dayText(goal.due)}) is today or has passed, and ${riskHours(r.todo)} are still to do.`);
    else {
      if (r.planned < r.todo) why.push(`The calendar is ${riskHours(r.todo - r.planned)} short: ${riskHours(r.todo)} are still to do and only ${riskHours(r.planned)} of the goal's weekly hours fall before ${dayText(r.finish)}. Add hours to its weekly calendar.`);
      if (r.pace !== null && r.pace < r.todo) why.push(`Your pace is ${riskHours(r.todo - r.pace)} short: at the rate of the days worked so far you would do ${riskHours(r.pace)} of the ${riskHours(r.todo)} left. You would need about ${perDay(r.todo)} a day.`);
      if (r.free < r.todo) why.push(`There is not the time: ${riskHours(r.todo)} are still to do and about ${riskHours(r.free)} of waking time is free before ${dayText(r.finish)} once the other goals and events are counted. Move the deadline, lower the estimate, or free up time.`);
    }
  }
  const how = element("details", {}, element("summary", { textContent: "How this is worked out" }),
    ...["The work should be finished two days before the day to finish by, always, so that there is room for fixing and checking.",
      `What is still to do is the estimate less the time you have logged, or spent on the goal's web resources and in terminals: ${riskHours(r.todo)}.`,
      "Then the goal is at risk if any one of three things falls short of that, counting from today:",
      "1. the hours the goal has on the calendar (its weekly hours, each week);",
      "2. the hours it would get at the pace of the days it has been active so far (needs three days);",
      "3. the free waking time: from when you are ready in the morning to bed time, less the other goals' hours and the timed events.",
      "A goal that is not at risk has enough on all three."].map(text => element("p", { className: "muted", textContent: text })));
  return [element("p", { className: r.status === "risk" ? "late" : "muted", textContent: r.status === "risk"
      ? `At risk of missing ${dayText(goal.due)}. ${riskHours(r.todo)} to do by ${r.days ? dayText(r.finish) : "now"}.` : `On track for ${dayText(goal.due)}. ${riskHours(r.todo)} to do by ${dayText(r.finish)}.` }),
    ...(why.length ? [element("h4", { textContent: "Why it is at risk" }), element("ul", { className: "risk-lines" }, ...why.map(t => element("li", { textContent: t })))] : []),
    element("h4", { textContent: "What was checked" }), element("ul", { className: "risk-lines" }, ...long), how];
}

// What the Goal Shepherd would say of the goal now, with a way to act on it.
function adviceBanner(goal) {
  const advice = adviceFor(goal);
  if (!advice) return [];
  const go = (text, id) => button(text, () => { const node = $(id); node?.scrollIntoView({ block: "center" }); node?.focus?.(); });
  const p = progressOf(goal);
  const noHours = !goal.slots.some(s => s.end > s.start);
  return [element("div", { className: "advice", role: "status" }, element("p", { textContent: advice.text }),
    element("div", { className: "actions" },
      ...(noHours || isRisky(goal) || ["stalled", "notime", "plan"].includes(advice.kind) ? [go(isRisky(goal) || advice.kind === "plan" ? "Put it on the calendar" : "Give it hours", "p-hours")] : []),
      ...(isRisky(goal) ? [go("Put it off", "p-putoff")] : []),
      ...(advice.kind === "empty" || (advice.kind === "due" && p.pending.length === 0) ? [go("List its tasks", "t-new")] : []),
      ...(advice.kind !== "empty" ? [go("Log time", "p-log")] : [])))];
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

// The goal's target, set on its card: saved as soon as a part is changed (an empty amount takes it away). The part changed has its
// border flash green once the server has it, red if it couldn't be saved.
function targetRow(goal) {
  const t = goalTarget(goal);
  const amount = element("input", { type: "number", min: 0.25, max: 744, step: 0.25, value: t?.amount ?? "", placeholder: "none", ariaLabel: `Target for ${goal.name}: how much` });
  const unit = element("select", { ariaLabel: `Target for ${goal.name}: times or hours` }, new Option("times", "times", false, (t?.unit ?? "times") === "times"), new Option("hours", "hours", false, t?.unit === "hours"));
  const per = element("select", { ariaLabel: `Target for ${goal.name}: a day, a week or a month` },
    ...[["week", "a week"], ["day", "a day"], ["month", "a month"]].map(([v, text]) => new Option(text, v, false, (t?.per ?? "week") === v)));
  const fields = { amount, unit, per };
  for (const [name, node] of Object.entries(fields)) {
    node.dataset.target = name;
    node.onchange = () => {
      const next = { amount: Number(amount.value), unit: unit.value, per: per.value };
      const clearing = amount.value.trim() === "";
      if (clearing && !t) return;
      amount.setCustomValidity(clearing || goalTarget({ target: next }) ? "" : targetProblem(next.unit));
      if (!amount.reportValidity()) return;
      change(goal.id, g => ({ ...g, target: clearing ? undefined : next })).then(() => {
        // The card was drawn afresh, so the part is found again.
        const again = [...document.querySelectorAll("li.goal")].find(n => n.dataset.id === goal.id)?.querySelector(`[data-target="${name}"]`);
        if (!again) return;
        again.classList.remove("flash-saved", "flash-failed");
        void again.offsetWidth; // so that the flash starts over
        again.classList.add($("store-warning") ? "flash-failed" : "flash-saved");
      });
    };
  }
  // Using it must not pick or drag the card.
  const row = element("div", { className: "card-target" }, element("span", { className: "muted", textContent: "Target" }), amount, unit, per);
  row.onpointerdown = event => event.stopPropagation();
  return row;
}

function card(goal) {
  const item = element("li", { className: `item goal${goal.id === current ? " current" : ""}${isRisky(goal) ? " at-risk" : ""}` });
  item.dataset.id = goal.id;
  item.style.setProperty("--c", goal.colour);
  const grip = gripFor(item, goal.name, keepOrder);
  item.onpointerdown = event => startDrag(item, event, keepOrder);
  item.onclick = event => { if (!goal.met && !event.target.closest("button, details, select, input, .confirm")) pick(goal.id); };
  const picture = pictureOf(goal);
  const advice = adviceFor(goal);
  const risky = isRisky(goal);
  const resting = !goal.met && goal.pausedUntil > todayKey();
  // The title opens the goal's own page; a click elsewhere on the card picks the goal.
  const name = button(goal.name, () => { if (!goal.met) current = goal.id; location.hash = goal.id; }, { className: "name", title: `Details of ${goal.name}` });
  const meta = element("span", { className: "muted", textContent: total(goal) });
  const type = goal.met ? element("span", { className: "muted", textContent: typeOf(goal) }) : typeSelect(goal);
  const remove = button("✕", () => { doomed = goal.id; render(); }, { className: "close", title: "Delete", ariaLabel: `Delete ${goal.name}` });
  item.append(picture, name, ...(goal.met ? [element("div", { className: "row" }, meta, detailsButton(goal))] : []), type,
    ...(finishText(goal, new Date()) ? [finishLine(goal)] : []),
    ...(goal.met ? [] : [targetRow(goal)]),
    progressLine(goal),
    ...(risky ? [element("span", { className: "risk-badge", textContent: "⚠ At risk", title: risks.get(goal.id).reasons.join(" ") })] : []),
    ...(advice && advice.kind !== "risk" ? [element("span", { className: "late needs", textContent: NEEDS[advice.kind], title: advice.text })] : []),
    ...(resting ? [element("span", { className: "muted needs", textContent: `Resting until ${dayText(goal.pausedUntil)}` })] : []),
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
  $("d-advice").replaceChildren(...adviceBanner(goal));
  $("d-state").replaceChildren(stateBand(goal));
  $("d-delete").replaceChildren(doomed === goal.id ? confirmDelete(goal)
    : button("Delete goal", () => { doomed = goal.id; render(); }));
  const panel = (title, ...children) => element("section", { className: "card" }, element("h2", { textContent: title }), ...children);
  // A part of a panel with a heading of its own, for what belongs with the panel's subject.
  const sub = (title, ...children) => [element("h3", { textContent: title }), ...children];
  $("d-type").replaceChildren(typeSelect(goal));
  $("d-panels").replaceChildren(
    ...(goal.met ? [] : LINKS.map(kind => panel(kind.title, ...linksPanel(goal, kind)))),
    panel("Finish by", finishForm(goal), ...(goal.met ? [] : sub("Target", ...targetPanel(goal)))),
    panel("Risk of slipping the deadline", ...riskPanel(goal), ...sub("Put off", ...putOffPanel(goal))), panel("Progress", ...progressPanel(goal)), panel("Tasks and events", ...tasksPanel(goal)),
    panel("Travel", travelForm(goal)), panel("Hours each week", element("p", { className: "muted", textContent: "These are the hours on your goals calendar, the weekly template you paint on the Goals page. Hours changed only on the Plan page's calendar are not listed here." }), ...hoursPanel(goal)),
    ...(goal.met ? [] : [panel("Sub-goals", subgoalsPanel(goal))]),
    panel("Days active", ...activityPanel(goal)));
  // Where the banner's buttons lead.
  const find = title => [...$("d-panels").children].find(n => n.querySelector("h2")?.textContent === title);
  const hours = find("Hours each week"), progress = find("Progress"), putOff = [...$("d-panels").querySelectorAll("h3")].find(n => n.textContent === "Put off");
  if (hours) { hours.id = "p-hours"; hours.tabIndex = -1; }
  if (putOff) { putOff.id = "p-putoff"; putOff.tabIndex = -1; }
  if (progress) progress.querySelector("input[type=number]")?.setAttribute("id", "p-log");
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
  // The risk of each goal slipping its day to finish by, from the goals as they stand and the calendar's tasks.
  const tasksNow = allTasks(), openGoals = goals.filter(g => !g.met).map(withContent);
  risks.clear();
  for (const g of openGoals) risks.set(g.id, goalRisk(g, openGoals, tasksNow, todayKey(), routineNow()));
  weekBar();
  if (!goalOf(current) || goalOf(current).met) current = goals.find(g => !g.met)?.id;
  if (!$("overview").hidden) weekTop = $("week").querySelector(".scroll")?.scrollTop ?? weekTop;
  const goal = shown();
  // This page is for one goal's details; the goals together are on the Plan page.
  if (!goal) { location.replace(planAddress()); return; }
  $("overview").hidden = !!goal;
  $("goal-page").hidden = !goal;
  if (goal) showGoal(goal);
  $("week").classList.toggle("painting", painting);
  $("week").replaceChildren(weekGrid());
  $("week").querySelector(".scroll").scrollTop = weekTop;
  modeBar();
  // Goals that have been worked on come first, then those not yet worked on.
  const open = goals.filter(g => !g.met), atRisk = open.filter(isRisky), rest = open.filter(g => !isRisky(g));
  const worked = rest.filter(workedOn);
  $("risk-list").replaceChildren(...atRisk.map(card));
  $("goal-list").replaceChildren(...worked.map(card));
  $("idle-list").replaceChildren(...rest.filter(g => !worked.includes(g)).map(card));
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
  let shown = { "risk-list": 0, "goal-list": 0, "idle-list": 0 };
  for (const item of document.querySelectorAll("#risk-list > li, #goal-list > li, #idle-list > li, #done-list > li")) {
    const goal = goalOf(item.dataset.id);
    item.hidden = !(stateOf(goal).startsWith(wanted) || [goal.name, typeOf(goal)].some(text => text.toLowerCase().includes(wanted)));
    if (!item.hidden) { found++; if (goal.met) met++; else shown[item.parentElement.id]++; }
  }
  $("at-risk").hidden = !shown["risk-list"];
  $("worked").hidden = !shown["goal-list"];
  $("not-started").hidden = !shown["idle-list"];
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
  if (event.detail === "content-time" || event.detail === "content-days" || event.detail === "tasks" || event.detail === "routine") render();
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
