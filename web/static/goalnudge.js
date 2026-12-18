// The Plan page's goal capsule: a button under the calendar's toolbar naming the current goal (the one whose hours are on now,
// else the next today, else the first open one). It opens a popup with what the Goal Shepherd would say about the goal,
// and the parts of the goal's own page that get it going: the tasks under it, and the time logged for it.
// Runs after plan.js, whose `tasks`, `commit`, `element`, `button` and `withDone` it uses.
(() => {
  const $g = id => document.getElementById(id);
  const capsule = $g("goal-capsule"), dialog = $g("goal-dialog"), body = $g("goal-body");
  let shownId = "";

  const openGoals = () => (store.get("goals") || []).filter(g => !g.met && !g.inactive);
  function currentGoal() {
    const open = openGoals();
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
    const progress = $g("goal-progress");
    body.replaceChildren(
      element("h2", { textContent: goal.name }),
      element("ul", { className: "nudges" }, ...nudges(goal).map(text => element("li", { textContent: text }))),
      element("h3", { textContent: "Tasks and events" }), taskRows(goal), form,
      progress,
      element("p", {}, element("a", { href: `${dialog.dataset.goals}#${encodeURIComponent(goal.id)}`, textContent: "Open the goal's page" })));
    drawProgress();
  }

  const progressBox = element("div", { id: "goal-progress", className: "shepherd-progress" });
  document.body.append(progressBox); // kept apart, and placed in the popup each time it is drawn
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
  addEventListener("store", event => { if (event.detail === "goals" || event.detail === "tasks") { showCapsule(); if (dialog.open) draw(); } });
  setInterval(showCapsule, 60000);
  showCapsule();
})();
