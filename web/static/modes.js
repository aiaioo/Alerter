// Brainstorm goals and Prioritize goals, the first two modes of the Plan page, shown in place of the calendar: in the one, goals are
// made (with the New goal form of the Goals tab, brought up here); in the other, their capsules are dragged into and out of the
// week's priority area. The priorities are kept as in weeks-core.js. Runs after plan.js, whose `store`, `element`, `button`,
// `allGoals`, `planning` and `render` it uses.

let priorityWeek = 0; // The week whose priorities are on show: 0 is this week, 1 is next week, as in Allocate time.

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

// Adds the goals to the priorities of another week; those already there stay.
function copyPriorities(week, ids) {
  const doc = store.get(PRIORITY_KEY), next = ids.reduce((made, id) => withPriority(made, week, id, true), doc);
  if (next === doc) return;
  store.set(PRIORITY_KEY, next);
  render();
}

// A goal's capsule, which is dragged from one area to the other (or, from the keyboard, moved by pressing it).
function draggableGoal(goal, week, chosen) {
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
    list.length ? element("div", { className: "capsules" }, ...list.map(g => draggableGoal(g, monday, className === "priority")))
      : element("span", { className: "muted", textContent: empty }));
  const priorities = zone("Priorities", "priority", chosen, "Drag goals here.");
  // This week's priorities can be copied to next week, and next week's back to this one.
  const other = addDays(mondayOf(todayKey()), (1 - priorityWeek) * 7);
  const added = chosen.filter(g => !prioritiesOf(store.get(PRIORITY_KEY), other).includes(g.id));
  const name = priorityWeek ? "Copy to prev week" : "Copy to next week";
  priorities.append(element("div", { className: "actions" }, button(name, () => copyPriorities(other, chosen.map(g => g.id)), { disabled: !added.length,
    title: added.length ? `Add these goals to ${priorityWeek ? "this" : "next"} week's priorities` : chosen.length ? "They are all there already" : "There are no priorities to copy" })));
  return [
    element("div", { className: "mode-switch", role: "group", ariaLabel: "Which week's priorities" }, ...weeks),
    element("p", { className: "muted", textContent: "Drag the goals that matter most in the week into the priority area, and drag them out to take them off." }),
    element("h3", { textContent: `Priorities (${chosen.length})` }),
    priorities,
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
  // The tabs below, with the goals' cards, are put away while goals are being made.
  $("tabs-card").hidden = brainstorm;
  // Each capsule, with a square, leads to the goal's own page.
  if (brainstorm) $("brainstorm-goals").replaceChildren(...allGoals().filter(g => !g.met).map(g => {
    const link = capsuleOf("a", g);
    link.href = `${$("goal-dialog").dataset.goals}#${encodeURIComponent(g.id)}`;
    link.title = `Details of ${g.name}`;
    return element("li", {}, link);
  }));
  if (planning === "prioritize") $("prioritize-panel").replaceChildren(...priorityBoard());
}

// The Shepherds page links here to have the week's priorities chosen.
if (location.hash === "#prioritize") {
  history.replaceState(null, "", location.pathname + location.search);
  setMode("prioritize");
}
