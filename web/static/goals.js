// A goal's own page (at /goals/#<id>): its hours by the clock, web resources, sub-goals, travel, target, putting it off, progress,
// tasks and the reasons it is at risk. All the goals together, and their calendar, are on the Plan page.
// Kept in the user's account (store.js). The slot rules are in goals-core.js.

const $ = id => document.getElementById(id);
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const WEEK = [1, 2, 3, 4, 5, 6, 0];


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

let goals = store.get("goals") || [];
// The goal whose deletion is being confirmed.
let doomed;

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
  keepHistory(today);
  // A change to a day's hours is logged, so that changes made on the day itself can be told.
  const saved = store.get("goals") || [];
  const was = Object.fromEntries(goals.map(g => [g.id, saved.find(s => s.id === g.id)?.slots]));
  const edit = goalEdit(was, Object.fromEntries(goals.map(g => [g.id, g.slots])), mondayOf(today));
  if (edit) store.set("goal-edits", { edits: [...(store.get("goal-edits")?.edits || []), edit].slice(-EDIT_LOG) });
  const sent = store.set("goals", goals);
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
// Giving a goal hours puts it to use, so it becomes active.
const addHours = (id, slot) => change(id, g => {
  const goal = reopened(goals, g);
  return { ...goal, slots: join(goal.slots, slot) };
});

function total(goal) {
  const minutes = goal.slots.reduce((sum, s) => sum + s.end - s.start, 0);
  return minutes ? `${+(minutes / 60).toFixed(2)} h a week` : "No hours yet";
}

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
    addHours(goal.id, slot);
  };
  return form;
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

// Ticks mark which other goals are this one's sub-goals.
function subgoalsPanel(goal) {
  const rows = inGoalOrder(subgoalChoices(goals, goal)).map(other => {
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

const STATES = [["inactive", "Inactive"], ["active", "Active"], ["completed", "Completed"]];
const stateOf = goal => goal.met ? "completed" : goal.inactive ? "inactive" : "active";

// An inactive or completed goal gives its hours back.
function setState(id, state) {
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
  // Its border flashes green once the choice is saved, or red if it couldn't be.
  select.onchange = () => change(goal.id, g => ({ ...g, type: select.value })).then(() => {
    // The page was drawn afresh, so the choice is found again.
    $("d-type").querySelector("select")?.classList.add(document.getElementById("store-warning") ? "flash-failed" : "flash-saved");
  });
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

// A goal past its end date and not completed can be put off, as on the Shepherds page (dueIn and withDue in aims-core.js).
const deferButtons = goal => isLate(goal, new Date()) ? ["week", "month"].map(span => button(`Defer a ${span}`,
  () => change(goal.id, g => withDue(g, dueIn(todayKey(), span), todayKey())), { title: `End date: ${dueIn(todayKey(), span)}` })) : [];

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

// "3 days ago", "yesterday", "today".
const agoText = days => days === 0 ? "today" : days === 1 ? "yesterday" : `${days} days ago`;

// How far along a goal is: in words, the last day something was done, and a bar if it has tasks or an estimate to measure by.
function progressSummary(goal) {
  const p = progressOf(goal);
  const estimateMinutes = Number(goal.estimate) > 0 ? goal.estimate * 60 : 0;
  const bar = p.total ? { value: p.done, max: p.total } : estimateMinutes && p.minutes ? { value: Math.min(p.minutes, estimateMinutes), max: estimateMinutes } : null;
  // With no tasks and no time logged, the line already says that nothing is recorded.
  const last = p.last ? `Last progress ${agoText(dayGap(p.last, todayKey()))}.` : p.total || p.minutes ? "Nothing done for it yet." : "";
  // A goal that is complete says how long it took: its hours on the Fine-tune goals calendar.
  const complete = goal.met || p.completion === 100, now = new Date();
  const logged = complete ? `${hoursText1(calendarMinutes(goal, store.get(HISTORY_KEY), goals, store.get(ACTUAL_KEY),
    (p.completion === 100 ? goal.completionOn : goal.metOn) || todayKey(), todayKey(), now.getHours() * 60 + now.getMinutes()))} h spent. `
    : p.total && p.minutes ? `${hoursText1(p.minutes)} h logged. ` : "";
  return { p, bar, text: `${progressText(p, goal)} ${logged}${last}`.trim() };
}

// The slider on which the user says how complete a goal is.
function completionSlider(goal, p) {
  const value = p.completion ?? 0;
  const slider = element("input", { type: "range", min: 0, max: 100, step: 5, value, ariaLabel: `Completion of ${goal.name}` });
  const said = element("output", { textContent: p.completion === null ? "not set" : `${value}%` });
  slider.oninput = () => { said.textContent = `${slider.value}%`; };
  slider.onchange = () => { slider.blur(); change(goal.id, g => ({ ...g, completion: Number(slider.value), completionOn: todayKey() })); };
  return element("label", { className: "completion" }, "Completion ", slider, said);
}

// How far along a goal is, in words, and the slider to say how complete it is.
function progressPanel(goal) {
  const { p, bar, text } = progressSummary(goal);
  const parts = [element("p", { className: "muted", textContent: text })];
  const content = withContent(goal).worked?.length - (goal.worked?.length || 0);
  if (content > 0) parts.push(element("p", { className: "muted", textContent: `Includes time on its web resources, on ${content} day${content === 1 ? "" : "s"}.` }));
  if (goal.met) return bar ? [...parts, element("progress", { value: bar.value, max: bar.max, ariaLabel: `Progress on ${goal.name}` })] : parts;
  parts.push(completionSlider(goal, p));
  // The time so far, a line for each day: the tasks ticked off, the minutes once logged by hand, and the time on web resources and
  // in terminals, which the app measures.
  const sum = list => { const by = new Map(); for (const w of list || []) by.set(w.day, (by.get(w.day) || 0) + w.minutes); return by; };
  const logged = sum(goal.worked), all = sum(withContent(goal).worked), ticked = new Map();
  for (const [day, minutes] of taskTimes(allTasks().filter(t => t.goal === goal.id), todayKey())) {
    ticked.set(day, (ticked.get(day) || 0) + minutes);
    all.set(day, (all.get(day) || 0) + minutes);
  }
  const days = [...all.keys()].sort().reverse().slice(0, 14).map(d => {
    const done = ticked.get(d) || 0, rest = all.get(d) - (logged.get(d) || 0) - done;
    const when = new Date(`${d}T12:00`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
    const entries = (goal.worked || []).filter(w => w.day === d).map(w => element("li", {},
      element("span", { textContent: `${w.at ? `${w.at}: ` : ""}${w.minutes} min` }),
      button("✕", () => change(goal.id, g => { const list = g.worked || []; const at = list.indexOf(list.find(x => x.day === w.day && x.minutes === w.minutes && x.at === w.at)); return { ...g, worked: list.filter((_, i) => i !== at) }; }),
        { title: "Remove", ariaLabel: `Remove ${w.minutes} minutes${w.at ? ` at ${w.at}` : ""} on ${d}` })));
    if (done) entries.push(element("li", {}, element("span", { className: "muted", textContent: `${done} min of tasks done` })));
    if (rest > 0) entries.push(element("li", {}, element("span", { className: "muted", textContent: `${rest} min on web resources and in terminals` })));
    return element("li", { className: "day-log" }, element("strong", { textContent: `${when}: ${all.get(d)} min` }), element("ul", { className: "items hour-list" }, ...entries));
  });
  return [...parts, ...(days.length ? [element("p", { className: "muted", textContent: "Time so far, by day" }), element("ul", { className: "items day-logs" }, ...days)] : [])];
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
  const t = goalTarget(goal), { units, pers } = targetChoices(goal);
  const amount = element("input", { type: "number", min: 0.25, max: 744, step: 0.25, value: t?.amount ?? 3, required: true, ariaLabel: "How much" });
  const unit = element("select", { ariaLabel: "Times or hours" }, ...units.map(v => new Option(v, v, false, (t?.unit ?? "times") === v)));
  const per = element("select", { ariaLabel: "How often" }, ...pers.map(v => new Option(`a ${v}`, v, false, (t?.per ?? "week") === v)));
  const form = element("form", { className: "slot-form" }, element("label", {}, "I want to do it ", amount, unit, per),
    element("button", { className: "primary", textContent: "Save target" }));
  form.onsubmit = event => {
    event.preventDefault();
    const next = { amount: Number(amount.value), unit: unit.value, per: per.value };
    amount.setCustomValidity(goalTarget({ ...goal, target: next }) ? "" : targetProblem(next.unit));
    if (!amount.reportValidity()) return;
    change(goal.id, g => ({ ...g, target: next }));
  };
  const gap = t ? goalGap(goal) : null;
  const status = t ? element("p", { className: gap ? "late" : "muted", textContent: gap ?? "Your calendar has what you want." }) : element("p", { className: "muted", textContent: `No target. Say how often${units.includes("hours") ? ", or for how long," : ""} you want to work on it, and the Shepherd will ask you to put it on the calendar.` });
  return [status, form, ...(t ? [button("Clear target", () => change(goal.id, g => ({ ...g, target: undefined })))] : [])];
}

// The target's part of the goal's page. A habit-forming or keeping-in-touch goal always has the form; a goal of another type
// has it once it is marked as recurrent.
function targetSection(goal) {
  if (isHabitType(goal) || goal.type === "Keeping-in-touch") return targetPanel(goal);
  const recurrent = switchBox("Recurrent", goal.recurrent, on => change(goal.id, g => ({ ...g, recurrent: on })));
  return [recurrent, ...(goal.recurrent ? targetPanel(goal) : [])];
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
      ...(advice.kind !== "empty" ? [go("Set completion", "p-log")] : [])))];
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
  $("d-total").replaceChildren(total(goal), element("br"), finishLine(goal),
    ...(isLate(goal, new Date()) ? [element("span", { className: "actions" }, ...deferButtons(goal))] : []));
  $("d-advice").replaceChildren(...adviceBanner(goal));
  $("d-state").replaceChildren(stateBand(goal));
  $("d-timesheet").replaceChildren(switchBox("Keep a timesheet", goal.timesheet, on => change(goal.id, g => ({ ...g, timesheet: on }))),
    element("p", { className: "muted", textContent: "Record the time you actually spend on this goal, in the Plan page's Timesheet mode. Switching it off keeps what is entered." }));
  $("d-delete").replaceChildren(doomed === goal.id ? confirmDelete(goal)
    : button("Delete goal", () => { doomed = goal.id; render(); }));
  const panel = (title, ...children) => element("section", { className: "card" }, element("h2", { textContent: title }), ...children);
  // A part of a panel with a heading of its own, for what belongs with the panel's subject.
  const sub = (title, ...children) => [element("h3", { textContent: title }), ...children];
  $("d-type").replaceChildren(typeSelect(goal));
  $("d-panels").replaceChildren(
    ...(goal.met ? [] : LINKS.map(kind => panel(kind.title, ...linksPanel(goal, kind)))),
    panel("Finish by", finishForm(goal), ...(goal.met ? [] : sub("Target", ...targetSection(goal)))),
    panel("Risk of slipping the deadline", ...riskPanel(goal), ...sub("Put off", ...putOffPanel(goal))), panel("Progress", ...progressPanel(goal)), panel("Tasks and events", ...tasksPanel(goal)),
    panel("Travel", travelForm(goal)), panel("Hours each week", element("p", { className: "muted", textContent: "These are the hours on your goals calendar, the weekly template you paint on the Goals page. Hours changed only on the Plan page's calendar are not listed here." }), ...hoursPanel(goal)),
    ...(goal.met ? [] : [panel("Sub-goals", subgoalsPanel(goal))]),
    panel("Days active", ...activityPanel(goal)));
  // Where the banner's buttons lead.
  const find = title => [...$("d-panels").children].find(n => n.querySelector("h2")?.textContent === title);
  const hours = find("Hours each week"), progress = find("Progress"), putOff = [...$("d-panels").querySelectorAll("h3")].find(n => n.textContent === "Put off");
  if (hours) { hours.id = "p-hours"; hours.tabIndex = -1; }
  if (putOff) { putOff.id = "p-putoff"; putOff.tabIndex = -1; }
  if (progress) progress.querySelector("input[type=range]")?.setAttribute("id", "p-log");
}

$("detail-form").onsubmit = event => {
  event.preventDefault();
  change(shown().id, g => ({ ...g, name: $("d-name").value.trim() }));
};

addEventListener("hashchange", () => { render(); scrollTo(0, 0); });

// The goal's page: the risk of each goal slipping its day to finish by is worked out from the goals as they stand and the tasks.
function render() {
  const goal = shown();
  // Only a goal has a page here; the goals together are on the Plan page.
  if (!goal) { location.replace(planAddress()); return; }
  const tasksNow = allTasks(), openGoals = goals.filter(g => !g.met).map(withContent);
  risks.clear();
  for (const g of openGoals) risks.set(g.id, goalRisk(g, openGoals, tasksNow, todayKey(), routineNow()));
  showGoal(goal);
}

addEventListener("store", event => {
  if (event.detail === "content-time" || event.detail === "content-days" || event.detail === "tasks" || event.detail === "routine") render();
  if (event.detail === "goals") { goals = store.get("goals") || []; known = snapshot(goals); render(); }
});
sendEvents(); // any that could not be sent before
// Websites needed for work are web resources needed now.
if (goals.some(g => mergeWork(g) !== g)) goals = goals.map(mergeWork);
render();
keepHistory(dayKey(new Date()));
// Goals already active when tracking began are counted from the first visit.
if (goals.some(g => track(g, dayKey(new Date())) !== g || "work" in g)) save();
