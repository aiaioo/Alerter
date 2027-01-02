// Create goals and Prioritize goals, the first two modes of the Plan page, shown in place of the calendar: in the one, goals are
// made (with a New goal form like that of the Goals tab); in the other, their capsules are dragged into and out of the
// week's priority area. The priorities are kept as in weeks-core.js. Runs after plan.js, whose `store`, `element`, `button`,
// `allGoals`, `planning` and `render` it uses.

// The week whose priorities are on show: 0 is this week and 1 next week, as in Rough-schedule goals; -1 is last week, and
// so on back. Weeks gone by are only for looking at.
let priorityWeek = 0;
let bothWeeks = false; // Whether the other of this week and next is shown as well, to drag goals from one to the other.

const capsuleOf = (tag, goal) => {
  const node = element(tag, { className: "capsule", textContent: goal.name });
  node.style.setProperty("--c", goal.colour);
  return node;
};

// "node" is the capsule that was tapped or dragged, if one was; a goal can have a capsule in each week's area.
function prioritize(week, id, on, node) {
  const doc = store.get(PRIORITY_KEY), next = withPriority(doc, week, id, on);
  if (next === doc) return;
  // Where its capsule is now, dragged or not, is where it is seen to set off from.
  const capsule = zone => $("prioritize-panel").querySelector(`${zone} [data-goal="${CSS.escape(id)}"]`);
  const from = planning === "prioritize" ? (node || capsule(".others"))?.getBoundingClientRect() : null;
  store.set(PRIORITY_KEY, next);
  render();
  if (from) glide(capsule(on ? `[data-week="${week}"]` : ".others"), from);
}

const GLIDE_MS = 450;

// Shows a node, already in its new place, travelling there from "from", so that it is seen where it has gone.
function glide(node, from) {
  if (!node || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const to = node.getBoundingClientRect();
  node.classList.add("gliding");
  node.animate([{ transform: `translate(${from.left - to.left}px, ${from.top - to.top}px)` }, { transform: "none" }],
    { duration: GLIDE_MS, easing: "ease-in-out" }).onfinish = () => node.classList.remove("gliding");
}

// Adds the goals to the priorities of another week; those already there stay.
function copyPriorities(week, ids) {
  const doc = store.get(PRIORITY_KEY), next = ids.reduce((made, id) => withPriority(made, week, id, true), doc);
  if (next === doc) return;
  store.set(PRIORITY_KEY, next);
  render();
}

// A tap on a goal moves it. The first after turning to this mode says so, and asks before moving it.
function tapGoal(goal, week, chosen, node) {
  const move = () => prioritize(week, goal.id, !chosen, node);
  if (tapExplained) return move();
  tapExplained = true;
  const dialog = $("tap-warning"), when = week > mondayOf(todayKey()) ? "next week" : "this week";
  $("tap-warning-title").textContent = chosen ? "Clicking or tapping takes a goal off the priorities" : "Clicking or tapping makes a goal a priority";
  $("tap-warning-what").textContent = chosen ? `Take “${goal.name}” off ${when}'s priorities?` : `Move “${goal.name}” into ${when}'s priorities?`;
  dialog.returnValue = ""; // so that Escape, after an earlier "Move it", moves nothing
  dialog.onclose = () => { if (dialog.returnValue === "move") move(); };
  dialog.showModal();
}

// A goal's capsule, which is tapped (or clicked, or pressed from the keyboard) to move it into or out of a week's
// priorities, or dragged: into a week's area adds it to that week (and leaves it in any it came from), and into the other
// goals takes it off the week it came from.
const TAP_SLACK = 6; // px a pointer may stray and still have only tapped
function draggableGoal(goal, week, chosen) {
  const node = capsuleOf("button", goal);
  node.type = "button";
  node.dataset.goal = goal.id;
  node.title = chosen ? `Click, tap or drag out to take it off these priorities${bothWeeks ? "; drag to the other week to copy it" : ""}` : "Click, tap or drag into a priority area";
  // Time-critical goals are marked, so that they are not passed over.
  const today = todayKey(), atRisk = atRiskIds(today);
  if (criticalGoals([goal], today, atRisk).length) {
    node.textContent = `⚠ ${goal.name}`;
    node.title += `. It is ${criticalText(goal, today, atRisk)}`;
  }
  let dragged = false;
  // A click with no pointer is from the keyboard. A tap is taken from its click, the last thing it sends, so that the
  // click can't land on a button of the dialog the tap opens.
  node.onclick = event => {
    if (!event.detail) prioritize(week, goal.id, !chosen, node);
    else if (!dragged) tapGoal(goal, week, chosen, node);
  };
  node.onpointerdown = down => {
    if (down.button !== 0) return;
    down.preventDefault();
    let at = down;
    dragged = false;
    const scrolled = scrollY; // The capsule goes with the page as it scrolls, so that is taken off.
    follow(move => {
      at = move;
      dragged ||= Math.hypot(move.clientX - down.clientX, move.clientY - down.clientY) > TAP_SLACK;
      // Only a drag: a capsule being dragged lets the pointer through, so a click on it would never reach it.
      node.classList.toggle("dragging", dragged);
      node.style.transform = `translate(${move.clientX - down.clientX}px, ${move.clientY - down.clientY + scrollY - scrolled}px)`;
    }, ok => {
      const zone = ok && dragged && document.elementFromPoint(at.clientX, at.clientY)?.closest(".drop-zone");
      // Moved while the capsule is still where it was let go, as it glides from there.
      if (zone?.classList.contains("priority")) prioritize(zone.dataset.week, goal.id, true, node);
      else if (zone && chosen) prioritize(week, goal.id, false, node);
      node.classList.remove("dragging");
      node.style.transform = "";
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
  // Back as far as the first week that has priorities, a week at a time.
  const back = weeksOfPriorities(store.get(PRIORITY_KEY), todayKey());
  const turn = (text, by, label, disabled) => button(text, () => { priorityWeek += by; render(); }, { ariaLabel: label, title: label, disabled });
  const switcher = [turn("‹", -1, "Earlier week", priorityWeek <= -back)];
  if (priorityWeek < 0) {
    const shown = button(`${priorityWeek === -1 ? "Last week" : "Week"} (${say(monday)} to ${say(addDays(monday, 6))})`, () => {}, { className: "primary" });
    shown.setAttribute("aria-pressed", true);
    switcher.push(shown, turn("›", 1, "Later week", false));
  }
  const bar = element("div", { className: "mode-switch", role: "group", ariaLabel: "Which week's priorities" }, ...switcher, ...weeks);
  if (priorityWeek < 0) {
    // As they were chosen, completed goals among them; a goal since deleted has no name left to show.
    const then = inGoalOrder(allGoals().filter(g => ids.includes(g.id)));
    const gone = ids.length - then.length;
    return [bar,
      element("p", { className: "muted", textContent: "The priorities of a week gone by can be looked at, not changed." }),
      element("h3", { textContent: `Priorities (${then.length})` }),
      then.length ? element("div", { className: "capsules" }, ...then.map(g => capsuleOf("span", g)))
        : element("p", { className: "muted", textContent: gone ? "" : "No priorities were chosen that week." }),
      ...(gone ? [element("p", { className: "muted", textContent: `${gone} more ${gone === 1 ? "has" : "have"} since been deleted.` })] : [])];
  }
  // Completed goals are left out; every area is in the standard order.
  const open = inGoalOrder(allGoals().filter(g => !g.met));
  const thisWeek = mondayOf(todayKey()), weekStarts = [thisWeek, addDays(thisWeek, 7)];
  const chosenFor = start => open.filter(g => prioritiesOf(store.get(PRIORITY_KEY), start).includes(g.id));
  // Any "controls" flow after the goals, on the same line where there is room.
  const zone = (name, className, start, list, empty, ...controls) => {
    const node = element("div", { className: `drop-zone ${className}`, role: "group", ariaLabel: name },
      element("div", { className: "capsules" },
        ...(list.length ? list.map(g => draggableGoal(g, start, className === "priority"))
          : [element("span", { className: "muted", textContent: empty })]),
        ...controls));
    node.dataset.week = start;
    return node;
  };
  // The chosen week's priorities, and the other week's too if asked for, each with its own list of past priorities and
  // button to copy all across; this week's comes first.
  const areas = weekStarts.flatMap((start, i) => {
    if (!bothWeeks && i !== priorityWeek) return [];
    const chosen = chosenFor(start), other = weekStarts[1 - i], there = prioritiesOf(store.get(PRIORITY_KEY), other);
    const added = chosen.filter(g => !there.includes(g.id));
    const copy = button(i ? "Copy to prev week" : "Copy all to next week", () => copyPriorities(other, chosen.map(g => g.id)),
      { className: "copy", disabled: !added.length, title: added.length ? `Add these goals to ${i ? "this" : "next"} week's priorities`
        : chosen.length ? "They are all there already" : "There are no priorities to copy" });
    const name = `${i ? "Next" : "This"} week's priorities`;
    const past = pastPriorityList(start, open.filter(g => !chosen.includes(g)));
    return [element("h3", { textContent: `${bothWeeks ? name : "Priorities"} (${chosen.length})` }),
      zone(name, "priority", start, chosen, "Click, tap or drag goals to put them here.", past, copy)];
  });
  const rest = open.filter(g => !chosenFor(monday).includes(g));
  const when = priorityWeek ? "next week" : "this week", otherWeek = priorityWeek ? "this week" : "next week";
  const both = button(bothWeeks ? `Hide ${otherWeek}` : `Show ${otherWeek} too`, () => { bothWeeks = !bothWeeks; render(); });
  return [
    bar,
    element("p", { className: "muted", textContent: `Click or tap the goals that matter most to move them into ${when}'s priorities, and again to take them off. ${
      bothWeeks ? "Drag a goal from one week to the other to copy it." : "They can be dragged too."}` }),
    ...areas,
    element("div", { className: "actions" }, both),
    element("h3", { textContent: "Other goals" }),
    zone("Other goals", "others", monday, rest, open.length ? "Every goal is a priority." : "No goals yet. Make some with Create goals."),
  ];
}

// A list of the goals that were priorities before a week and are still open, to choose one of as a priority of that week.
function pastPriorityList(week, rest) {
  const before = pastPriorities(store.get(PRIORITY_KEY), week);
  const past = rest.filter(g => before.includes(g.id));
  const list = element("select", { ariaLabel: "Add a past priority", disabled: !past.length,
    title: past.length ? "Goals that were priorities in earlier weeks and are not yet completed" : "No earlier priority is left to add" },
    element("option", { value: "", textContent: "Add a past priority…" }),
    ...past.map(g => element("option", { value: g.id, textContent: g.name })));
  list.onchange = () => { if (list.value) prioritize(week, list.value, true); };
  return list;
}

// Draws the panel of the mode that is on (renderCalendar in plan.js calls this).
function renderPlanning() {
  const brainstorm = planning === "brainstorm";
  $("brainstorm-panel").hidden = !brainstorm;
  $("prioritize-panel").hidden = planning !== "prioritize";
  // Each capsule, with a square, leads to the goal's own page.
  if (brainstorm) $("brainstorm-goals").replaceChildren(...inGoalOrder(allGoals().filter(g => !g.met)).map(g => {
    const link = capsuleOf("a", g);
    link.href = `${document.querySelector(".planner").dataset.goals}#${encodeURIComponent(g.id)}`;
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
