// Brainstorm goals and Prioritize goals, the first two modes of the Plan page, shown in place of the calendar: in the one, goals are
// made (with the New goal form of the Goals tab, brought up here); in the other, their capsules are dragged into and out of the
// week's priority area. The priorities are kept as in weeks-core.js. Runs after plan.js, whose `store`, `element`, `button`,
// `allGoals`, `planning` and `render` it uses.

let priorityWeek = 1; // The week whose priorities are on show: 0 is this week, 1 is next week, as in Allocate time.

const capsuleOf = (tag, goal) => {
  const node = element(tag, { className: "capsule", textContent: goal.name });
  node.style.setProperty("--c", goal.colour);
  return node;
};

function prioritize(week, id, on) {
  const doc = store.get(PRIORITY_KEY), next = withPriority(doc, week, id, on);
  if (next === doc) return;
  store.set(PRIORITY_KEY, next);
  render();
}

// A goal's capsule, which is dragged from one area to the other (or, from the keyboard, moved by pressing it).
function draggable(goal, week, chosen) {
  const node = capsuleOf("button", goal);
  node.type = "button";
  node.title = chosen ? "Drag out to take it off the priorities" : "Drag into the priority area";
  // A click with no pointer is from the keyboard.
  node.onclick = event => { if (!event.detail) prioritize(week, goal.id, !chosen); };
  node.onpointerdown = down => {
    if (down.button !== 0) return;
    down.preventDefault();
    node.classList.add("dragging");
    let at = down;
    follow(move => {
      at = move;
      node.style.transform = `translate(${move.clientX - down.clientX}px, ${move.clientY - down.clientY}px)`;
    }, ok => {
      const zone = ok && document.elementFromPoint(at.clientX, at.clientY)?.closest(".drop-zone");
      node.classList.remove("dragging");
      node.style.transform = "";
      if (zone) prioritize(week, goal.id, zone.classList.contains("priority"));
    });
  };
  return node;
}

function priorityBoard() {
  const monday = addDays(mondayOf(todayKey()), priorityWeek * 7);
  const say = key => format(key, { day: "numeric", month: "short" });
  const weeks = ["This week", "Next week"].map((name, i) => {
    const start = addDays(mondayOf(todayKey()), i * 7);
    const b = button(`${name} (${say(start)} to ${say(addDays(start, 6))})`, () => { priorityWeek = i; render(); }, { className: priorityWeek === i ? "primary" : "" });
    b.setAttribute("aria-pressed", priorityWeek === i);
    return b;
  });
  const ids = prioritiesOf(store.get(PRIORITY_KEY), monday);
  // Completed goals are left out; the priorities are in the order they were chosen.
  const open = allGoals().filter(g => !g.met);
  const chosen = ids.map(id => open.find(g => g.id === id)).filter(Boolean);
  const rest = open.filter(g => !ids.includes(g.id));
  const zone = (name, className, list, empty) => element("div", { className: `drop-zone ${className}`, role: "group", ariaLabel: name },
    list.length ? element("div", { className: "capsules" }, ...list.map(g => draggable(g, monday, className === "priority")))
      : element("span", { className: "muted", textContent: empty }));
  return [
    element("div", { className: "mode-switch", role: "group", ariaLabel: "Which week's priorities" }, ...weeks),
    element("p", { className: "muted", textContent: "Drag the goals that matter most in the week into the priority area, and drag them out to take them off." }),
    element("h3", { textContent: `Priorities (${chosen.length})` }),
    zone("Priorities", "priority", chosen, "Drag goals here."),
    element("h3", { textContent: "Other goals" }),
    zone("Other goals", "others", rest, open.length ? "Every goal is a priority." : "No goals yet. Make some with Brainstorm goals."),
  ];
}

// Draws the panel of the mode that is on (renderCalendar in plan.js calls this). The New goal form is moved, not redrawn, so
// that what is being typed in it stays.
function renderPlanning() {
  const form = $("goal-panel"), brainstorm = planning === "brainstorm";
  if (brainstorm && form.parentElement.id !== "brainstorm-form") $("brainstorm-form").append(form);
  else if (!brainstorm && form.parentElement.id === "brainstorm-form") $("tab-goals").prepend(form);
  $("brainstorm-panel").hidden = !brainstorm;
  $("prioritize-panel").hidden = planning !== "prioritize";
  if (brainstorm) $("brainstorm-goals").replaceChildren(...allGoals().filter(g => !g.met).map(g => capsuleOf("li", g)));
  if (planning === "prioritize") $("prioritize-panel").replaceChildren(...priorityBoard());
}
