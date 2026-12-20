// The first section of the Shepherds page: the Goal Shepherd's suggestions for today, shown as tasks, each of which can be put
// on the task list; the week's priorities are chosen here too. Also the tabs of the Shepherds' settings, further down.
// Rules in aims-core.js.
(() => {
  const box = $("aims");
  const goalsNow = () => store.get("goals") || [];
  const tasksNow = () => (store.get("tasks") || []).map(t => upgrade(t, () => crypto.randomUUID()));
  const chosen = () => (store.get("prefs") || {}).priorities;
  let choosing = false, drawn = "", moved = ""; // "moved" says which end date was last changed here

  const timedOn = today => day => {
    const weekday = weekdayOf(day);
    return new Set(goalsForAlarms(goalsNow(), store.get(NEXT_KEY), store.get("actuals"), day, today)
      .filter(g => !g.met && !g.inactive && g.slots.some(s => s.day === weekday && s.end > s.start)).map(g => g.id));
  };

  function addTask(s) {
    store.set("tasks", [...tasksNow(), { id: crypto.randomUUID(), title: s.title, repeat: "once", length: 30, due: null, dueTime: null, done: false, places: [],
      suggestion: s.key, ...(s.goalId ? { goal: s.goalId } : {}) }]);
    draw();
  }

  async function setDue(id, span) {
    const today = keyOf(new Date()), due = dueIn(today, span);
    const goals = goalsNow().map(g => g.id === id ? withDue(g, due, today) : g);
    moved = `${goals.find(g => g.id === id).name} now ends on ${new Date(`${due}T12:00`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric" })}.`;
    const sent = store.set("goals", goals);
    draw();
    await sent;
    // The extension is told, so that it has the goals as they now are.
    window.postMessage({ from: "minclutter-page", type: "goals" }, location.origin);
  }

  function choose(id, on) {
    const today = keyOf(new Date()), ids = prioritiesOn(goalsNow(), chosen(), today).filter(other => other !== id);
    store.set("prefs", { ...store.get("prefs"), priorities: { week: mondayOf(today), ids: on ? [...ids, id] : ids } });
    choosing = true;
    draw();
  }

  const LINKS = { plan: ["Open the plan", () => "/plan/"], goals: ["Open the goal", id => id ? `/goals/#${encodeURIComponent(id)}` : "/goals/"] };

  function row(s, tasks) {
    const listed = tasks.some(t => t.suggestion === s.key && !t.done);
    const actions = [];
    if (LINKS[s.to]) actions.push(element("a", { href: LINKS[s.to][1](s.goalId), textContent: s.to === "goals" && !s.goalId ? "Open your goals" : LINKS[s.to][0] }));
    // One click gives the goal an end date, or a later one.
    if (s.aim === "late" || s.key.startsWith("due:")) {
      for (const span of ["week", "month"]) {
        const text = s.aim === "late" ? `Defer a ${span}` : `In a ${span}`;
        actions.push(button(text, () => setDue(s.goalId, span), { title: `End date: ${dueIn(keyOf(new Date()), span)}` }));
      }
    }
    const add = button(listed ? "On your task list ✓" : "Add to task list", () => addTask(s), { disabled: listed });
    actions.push(add);
    return element("li", { className: "item" }, element("span", { className: "name", textContent: s.title }), element("span", { className: "actions" }, ...actions));
  }

  function picker(today) {
    const open = goalsNow().filter(g => !g.met), ids = prioritiesOn(goalsNow(), chosen(), today);
    if (!open.length) return [];
    const details = element("details", { className: "priorities", open: choosing },
      element("summary", { textContent: ids.length ? `This week's priorities: ${ids.map(id => open.find(g => g.id === id).name).join(", ")}` : "Choose this week's priorities" }),
      // Those with an end date first: they are the ones to choose among.
      element("ul", { className: "items" }, ...[...open].sort((a, b) => !a.due - !b.due).map(goal => {
        return element("li", {}, switchBox(`${goal.name}${goal.due ? "" : " (no end date)"}`, ids.includes(goal.id), on => choose(goal.id, on),
          { disabled: !ids.includes(goal.id) && ids.length >= PRIORITIES }));
      })));
    details.ontoggle = () => { choosing = details.open; };
    return [details];
  }

  function draw() {
    const today = keyOf(new Date()), tasks = tasksNow();
    const { status, suggestions } = aimsToday({ goals: goalsNow(), chosen: chosen(), today, timedOn: timedOn(today) });
    // What the daily check-in would say: days to finish by that are near, goals at risk or stalled, and the like.
    for (const { goal, kind, text } of goalCheckins(goalsNow(), tasks, today, routineOf(store.get("routine")))) {
      if (goal.due && goal.due < today && (kind === "due" || kind === "risk")) continue; // already asked to defer it
      suggestions.push({ key: `check:${goal.id}:${kind}`, title: text, to: "goals", goalId: goal.id });
    }
    const now = JSON.stringify([moved, status, suggestions, goalsNow().map(g => [g.id, g.name, g.due, g.met]), chosen(), tasks.filter(t => t.suggestion).map(t => [t.suggestion, t.done])]);
    if (now === drawn) return; // left as it is, so that focus is kept
    drawn = now;
    box.replaceChildren(
      element("h2", { textContent: "Suggested for today" }),
      goalsNow().some(g => !g.met)
        ? element("p", { className: "muted", textContent: [status.day, status.dates, status.priority].join(" · ") })
        : element("p", {}, element("a", { href: "/goals/", textContent: "Make your first goal" }), " to get suggestions."),
      ...(moved ? [element("p", { role: "status", textContent: moved })] : []),
      suggestions.length ? element("ul", { className: "items" }, ...suggestions.map(s => row(s, tasks)))
        : element("p", { className: "muted", textContent: "Nothing to suggest: your goals are in good shape today." }),
      ...picker(today));
  }

  addEventListener("store", draw);
  setInterval(draw, 60000);
  draw();

  // The tabs, one for each Shepherd; the arrow keys move along them.
  const tabs = [...$("shepherd-tabs").children];
  const show = chosenTab => {
    for (const tab of tabs) {
      const on = tab === chosenTab;
      tab.setAttribute("aria-selected", on);
      tab.tabIndex = on ? 0 : -1;
      $(tab.getAttribute("aria-controls")).hidden = !on;
    }
  };
  for (const tab of tabs) tab.onclick = () => show(tab);
  $("shepherd-tabs").onkeydown = event => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key], at = tabs.indexOf(event.target);
    if (!step || at < 0) return;
    const next = tabs[(at + step + tabs.length) % tabs.length];
    show(next);
    next.focus();
  };
  show(tabs[0]);
})();
