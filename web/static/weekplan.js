// Above the Plan page's calendar: the steps of planning the week (weekplan-core.js), with the one to do now and a button
// that turns to where it is done. It is there in every mode. Also chooses the mode the page opens in.
// Runs after plan.js, modes.js and allocate.js, whose `store`, `element`, `button`, `setMode`, `commit`, `tasks`,
// `cursor`, `view`, `setView`, `openedWith`,
// `priorityWeek`, `roughWeekShown` and `render` it uses.

let planAhead = null; // The Monday chosen here in place of the one planningMonday gives, at the end of a week.

function weekPlanNow() {
  const now = new Date(), today = keyOf(now);
  const usual = planningMonday(tasks, today, now.getHours() * 60 + now.getMinutes());
  const monday = planAhead && planAhead >= mondayOf(today) ? planAhead : usual;
  const atRisk = atRiskIds(today);
  return { today, atRisk, ...weekPlan({ goals: store.get("goals") || [], next: store.get(NEXT_KEY), actuals: store.get("actuals"),
    chosen: store.get(PRIORITY_KEY), tasks, monday, today, atRisk }) };
}

// Turns to a mode, on the week being planned where the mode shows one of two.
function turnTo(mode) {
  const { monday, today } = weekPlanNow();
  const ahead = monday > mondayOf(today) ? 1 : 0;
  setMode(mode);
  if (mode === "prioritize") priorityWeek = ahead;
  if (mode === "allocate") roughWeekShown = ahead;
  if (mode === "add" && mondayOf(cursor) !== monday) cursor = ahead ? monday : today;
  render();
}

const STEP_MODES = { goals: "brainstorm", priorities: "prioritize", hours: "allocate", tasks: "add" };

// Turns to where the step to do now is done.
function doStep() {
  turnTo(STEP_MODES[weekPlanNow().step] || "add");
  $("week-plan").scrollIntoView({ block: "nearest" });
}

// The mode the page opens in: making goals while there are none, then choosing priorities until the week has them, then
// giving them time, and after that adding tasks.
function openingMode() {
  const { open, steps } = weekPlanNow();
  const done = id => steps.find(s => s.id === id).done;
  return !open ? "brainstorm" : !done("priorities") ? "prioritize" : !done("hours") ? "allocate" : "add";
}

// A weekly event for planning, outside working hours; it is moved or removed like any other.
function setAside() {
  const now = new Date(), { date, time } = firstSession(keyOf(now), now.getHours() * 60 + now.getMinutes());
  const task = { id: crypto.randomUUID(), title: "Plan the week: priorities, time for them, and tasks", repeat: "weekly", length: 30,
    due: null, dueTime: null, done: false, places: [], suggestion: PLAN_KEY };
  commit([...tasks, addPlace(task, date, time, () => crypto.randomUUID())], `Planning is set for Sundays at ${time}`);
}

// Each time-critical goal that is not a priority of the week, with a button to make it one, or to leave it for today.
function criticalLines({ critical, atRisk, monday, today }, when) {
  const ignored = store.get("prefs")?.ignored || {};
  return critical.map(goal => ({ goal, key: `critical:${monday}:${goal.id}` })).filter(c => ignored[c.key] !== today).slice(0, CRITICAL_SHOWN)
    .map(({ goal, key }) => element("li", {},
      element("span", { textContent: `⚠ ${goal.name} is ${criticalText(goal, today, atRisk)}, and is not a priority ${when}.` }),
      button("Make it a priority", () => prioritize(monday, goal.id, true), { className: "primary" }),
      button("Not today", () => {
        const prefs = store.get("prefs") || {};
        store.set("prefs", { ...prefs, ignored: { ...prefs.ignored, [key]: today } });
        render();
      }, { ariaLabel: `Not today: ${goal.name}` })));
}

const CRITICAL_SHOWN = 3;
const STEP_BUTTONS = { goals: "Create goals", priorities: "Prioritize goals", hours: "Rough-schedule goals", tasks: "Add tasks" };

function renderWeekPlan() {
  const box = $("week-plan"), plan = weekPlanNow(), { step, monday, today } = plan, session = planSession(tasks);
  box.hidden = false;
  const ahead = monday > mondayOf(today), when = ahead ? "next week" : "this week";
  const say = key => format(key, { day: "numeric", month: "short" });
  const steps = element("ol", { className: "steps-row" }, ...plan.steps.map((s, i) => {
    const node = element("li", { className: s.done ? "done-step" : s.id === step ? "now-step" : "", textContent: `${s.done ? "✓" : i + 1} ${s.name}` });
    if (s.id === step) node.setAttribute("aria-current", "step");
    return node;
  }));
  const actions = [];
  if (step) actions.push(button(STEP_BUTTONS[step], doStep, { className: "primary" }));
  if (!session) actions.push(button("Set aside Sundays 18:00 to plan", setAside, { title: "Adds a weekly half hour to your calendar; move it to any time that suits you" }));
  // From Friday, or once this week is planned, next week can be started on.
  if (!ahead && (!step || (weekdayOf(today) + 6) % 7 >= 4)) actions.push(button("Plan next week", () => { planAhead = nextMondayOf(today); render(); }));
  if (planAhead === monday && ahead) actions.push(button("Back to this week", () => { planAhead = null; render(); }));
  const urgent = criticalLines(plan, when);
  box.replaceChildren(
    element("h3", { textContent: `Plan ${when}: ${say(monday)} to ${say(addDays(monday, 6))}` }), steps,
    element("p", { className: "week-next", textContent: step ? `${stepText(plan, when)}.${step === "tasks" ? " Click on its hours in the calendar to add one." : ""}`
      : `${when[0].toUpperCase()}${when.slice(1)} is planned.` }),
    ...(urgent.length ? [element("ul", { className: "critical" }, ...urgent)] : []),
    element("div", { className: "actions" }, ...actions));
}

if (!openedWith && openingMode() !== "add") {
  // Rough-schedule goals turns to the screen's usual view; the view last chosen is kept where it has it.
  const chosenView = view;
  turnTo(openingMode());
  if (allocating && view !== chosenView && ["half", "day", "week"].includes(chosenView)) {
    setView(chosenView);
    render();
  }
} else renderWeekPlan();
// A suggestion links here to have the step done.
function openPlanStep() {
  if (location.hash !== "#plan-week") return;
  history.replaceState(null, "", location.pathname + location.search);
  doStep();
}
openPlanStep();
addEventListener("hashchange", openPlanStep);
