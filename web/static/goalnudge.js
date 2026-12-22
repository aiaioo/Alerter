// The Plan page's goal capsule: a button under the mode buttons naming the current goal (the one whose hours are on now,
// else the next today, else the first open one). It opens a popup with what the Goal Shepherd would say about the goal,
// and the parts of the goal's own page that get it going: the tasks under it, and the time logged for it.
// Runs after plan.js, whose `tasks`, `commit`, `element`, `button` and `withDone` it uses.
(() => {
  const $g = id => document.getElementById(id);
  const capsule = $g("goal-capsule"), dialog = $g("goal-dialog"), body = $g("goal-body");
  let shownId = "";

  const openGoals = () => inGoalOrder((store.get("goals") || []).filter(g => !g.met && !g.inactive));
  // The open goals with today's hours as painted, where today was painted over.
  const todaysGoals = () => goalsForAlarms(openGoals(), store.get(NEXT_KEY), store.get("actuals"), todayKey(), todayKey());
  const timeLeft = goal => {
    const now = new Date(), at = now.getHours() * 60 + now.getMinutes();
    return (goal?.slots || []).some(s => s.day === now.getDay() && s.end > s.start && s.end > at);
  };
  function currentGoal() {
    const open = todaysGoals();
    const now = new Date(), at = now.getHours() * 60 + now.getMinutes();
    const slots = open.flatMap(g => (g.slots || []).filter(s => s.day === now.getDay() && s.end > s.start).map(s => ({ g, ...s })));
    return (slots.find(s => s.start <= at && at < s.end) || slots.filter(s => s.start > at).sort((a, b) => a.start - b.start)[0])?.g || open[0];
  }
  const line = text => element("p", { className: "muted", textContent: text });
  const mine = goal => tasks.filter(t => t.goal === goal.id && !t.kind);

  // What the Goal Shepherd would nudge about, from what is on the goal now.
  function nudges(goal) {
    const open = mine(goal).filter(t => t.repeat === "once" && !t.done);
    const first = open[0]?.title.split("\n")[0];
    const list = [`Have you started ${goal.name}? ${first ? `Start with ${first}.` : "Begin with the first small step."}`];
    if (!mine(goal).length) list.push("Nothing is listed under this goal yet. Add the first small task below, so that the Shepherd can tell you where to begin.");
    if (!(goal.slots || []).some(s => s.end > s.start)) list.push("No hours are given to this goal. Paint some on the calendar.");
    const last = (goal.worked || []).map(w => w.day).sort().pop();
    const today = keyOf(new Date());
    const gap = last ? Math.round((dateOf(today) - dateOf(last)) / 864e5) : null;
    if (gap === null) list.push("No time logged yet. Log what you do below, so that the Shepherd can see progress.");
    else if (gap >= 3) list.push(`No time logged for ${gap} days. Even ten minutes counts.`);
    return list;
  }

  function taskRows(goal) {
    const rows = mine(goal).map(task => {
      const once = task.repeat === "once";
      const tick = once ? element("input", { type: "checkbox", checked: !!task.done, ariaLabel: `Done: ${shortName(task)}` }) : null;
      if (tick) tick.onchange = () => { commit(tasks.map(t => t.id === task.id ? withDone(t, null, null, tick.checked) : t), `${shortName(task)}: ${tick.checked ? "done" : "not done"}`); draw(); };
      return element("li", { className: task.done ? "done" : "" }, ...(tick ? [tick] : []), element("span", { textContent: `${once ? "" : "↻ "}${shortName(task)}` }));
    });
    return element("ul", { className: "items hour-list goal-tasks" }, ...(rows.length ? rows : [element("li", { className: "muted", textContent: "Nothing listed yet" })]));
  }

  // Up to three free hours in what is left of today, two hours or more apart: clear of every goal's hours and travel,
  // of events and of getting ready, and before bed, with room for this goal's own travel either side.
  function freeHours(goal) {
    const today = todayKey(), day = weekdayOf(today), goals = goalsForAlarms(openGoals(), store.get(NEXT_KEY), store.get("actuals"), today, today);
    const routine = store.get("routine"), record = (store.get("shifts") || {})[today];
    const lines = routineLines(routine, day, record), at = kind => lines.find(l => l.kind === kind)?.at;
    const wake = at("wake") ?? 7 * 60, bed = at("bed") > wake ? at("bed") : at("bed") === undefined ? 22 * 60 : 1440;
    const ready = routineBand(routine, day, shiftOf(store.get("shifts"), today));
    const busy = [
      ...goals.flatMap(g => g.slots.filter(s => s.day === day)), ...travelBands(goals, day), ...(ready ? [ready] : []),
      ...dayPlan(tasks, today).filter(o => o.time && !o.done).map(o => ({ start: timeMinutes(o.time), end: timeMinutes(o.time) + (o.length || 30) })),
    ];
    const { before, after } = travelOf(goal), found = [];
    for (let start = Math.ceil(Math.max(wake, minutesNow()) / 30) * 30; start + 60 + after <= bed && found.length < 3; start += 30) {
      if (busy.some(b => b.start < start + 60 + after && b.end > start - before)) continue;
      found.push(start);
      start += 90; // with the step, the next is at least two hours on
    }
    return found;
  }

  // Gives the goal an hour today, as painting it on the calendar would (so Undo there takes it back).
  function book(goal, start) {
    const today = todayKey();
    const changes = [0, ACTUAL_CELL].map(m => [goal.id, weekdayOf(today), start + m, start + m + ACTUAL_CELL]);
    store.set(ACTUAL_KEY, painted(store.get(ACTUAL_KEY) || {}, new Map([[mondayOf(today), changes]])));
    render();
    showCapsule();
    draw();
  }

  // Ways to give a goal time when it has none left today.
  function scheduling(goal) {
    const free = freeHours(goal);
    const hours = free.map(start => button(`${timeOf(start)}–${timeOf(start + 60)}`, () => book(goal, start), { title: `Set this hour aside today for ${goal.name}` }));
    return [element("h3", { textContent: "Schedule it" }),
      element("p", { className: "muted", textContent: `No time is set aside for it for the rest of today. ${free.length ? "Pick a free hour:" : "There is no free hour left today."}` }),
      element("div", { className: "actions" }, ...hours),
      element("div", { className: "actions" }, button("Choose the time on today's calendar", () => allocate(goal), { className: "primary" }),
        button("Plan hours for the week", () => plan(goal)))];
  }

  // The rough calendar, on this week, with this goal to paint with: asking to plan its hours makes it a priority.
  function plan(goal) {
    dialog.close();
    cursor = todayKey(); roughBrush = goal.id; roughErasing = false; roughWeekShown = 0;
    openView(defaultView());
    setMode("allocate");
    prioritize(mondayOf(todayKey()), goal.id, true);
    document.querySelector(".calendar").scrollIntoView();
  }

  // Today's calendar, with painting on and this goal to paint with, a little before the present time.
  function allocate(goal) {
    dialog.close();
    cursor = todayKey(); brush = goal.id; tool = "goal";
    othersOpen = !prioritiesOf(store.get(PRIORITY_KEY), mondayOf(cursor)).includes(goal.id);
    openView("day");
    setMode("paint");
    const scroller = $g("grid").querySelector(".scroll");
    if (scroller) scroller.scrollTop = Math.max(0, minutesNow() / 60 - 1) * HOUR;
    document.querySelector(".calendar").scrollIntoView();
  }

  function draw() {
    const goal = openGoals().find(g => g.id === shownId);
    if (!goal) { body.replaceChildren(line("This goal is no longer open.")); return; }
    const title = element("input", { type: "text", maxlength: 200, required: true, pattern: ".*\\S.*", placeholder: mine(goal).length ? "The next task" : "The first task", ariaLabel: `A task for ${goal.name}` });
    const form = element("form", { className: "slot-form" }, element("label", { className: "stacked" }, "A task that would take this goal nearer to done ", title),
      element("button", { className: "primary", textContent: "Add task" }));
    form.onsubmit = event => {
      event.preventDefault();
      const text = title.value.trim();
      if (!text) return;
      commit([...tasks, { id: newId(), title: text, repeat: "once", length: 30, due: null, dueTime: null, done: false, places: [], goal: goal.id }], `${shortName({ title: text })}: added to ${goal.name}`);
      draw();
      body.querySelector("input[type=text]")?.focus(); // ready for the next one
    };
    const progress = progressBox;
    const todays = todaysGoals().find(g => g.id === goal.id);
    const ahead = (todays?.slots || []).filter(s => s.day === weekdayOf(todayKey()) && s.end > minutesNow()).sort((a, b) => a.start - b.start);
    const give = timeLeft(todays) ? [line(`Set aside today: ${ahead.map(s => `${timeOf(s.start)}–${timeOf(s.end)}`).join(", ")}.`)] : scheduling(goal);
    body.replaceChildren(
      element("h2", { textContent: goal.name }),
      element("ul", { className: "nudges" }, ...nudges(goal).map(text => element("li", { textContent: text }))),
      ...give,
      element("h3", { textContent: "Tasks and events" }), taskRows(goal), form,
      progress,
      element("p", {}, element("a", { href: `${dialog.dataset.goals}#${encodeURIComponent(goal.id)}`, textContent: "Open the goal's page" })));
    drawProgress();
  }

  const progressBox = element("div", { id: "goal-progress", className: "shepherd-progress" });
  // Kept off the page until the popup is drawn, which places it there.
  const drawProgress = mountProgress(progressBox, undefined, () => shownId);

  function showCapsule() {
    const goal = currentGoal();
    capsule.hidden = !goal;
    if (!goal) return;
    capsule.replaceChildren(element("button", { type: "button", className: "goal-capsule", title: "Goal Shepherd's nudges, tasks and progress for this goal",
      onclick: () => { shownId = goal.id; draw(); dialog.showModal(); } },
      element("span", { className: "dot", style: `background:${goal.colour || "var(--accent)"}` }), element("span", { textContent: goal.name })));
  }

  $g("goal-close").onclick = () => dialog.close();
  addEventListener("store", event => { if (["goals", "tasks", "actuals"].includes(event.detail)) { showCapsule(); if (dialog.open) draw(); } });
  setInterval(showCapsule, 60000);
  showCapsule();
})();
