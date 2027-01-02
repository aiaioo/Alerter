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

// The hours a goal has in a week: as planned for this week and next, and for a week gone by as it was painted, or else as
// it was intended.
function habitSlots(id, week, today) {
  if (week >= mondayOf(today)) return goalsFor(allGoals(), store.get(NEXT_KEY), week, today).find(g => g.id === id)?.slots || [];
  const painted = store.get(ACTUAL_KEY)?.[week]?.slots;
  const slots = painted ? painted.filter(s => s[0] === id).map(s => s.slice(1))
    : intendedFor(store.get(HISTORY_KEY), allGoals(), week).find(g => g.id === id)?.slots || [];
  return slots.map(([day, start, end]) => ({ day, start, end }));
}

// The hours of an earlier week given to a goal again in the week that begins on "monday", as far as they are still to come
// and no other goal has them: { base, state } as keepRough takes them, or null if none is.
function habitRepeat(id, slots, monday, today) {
  const base = { goals: allGoals(), next: store.get(NEXT_KEY) };
  const viewed = goalsFor(base.goals, base.next, monday, today);
  const used = blocking(viewed, id).filter(other => other.goal.id !== id);
  const free = slots.filter(s => addDays(monday, (s.day + 6) % 7) >= today).flatMap(s => without(s, used));
  if (!free.length) return null;
  const list = viewed.map(g => g.id === id ? { ...g, slots: free.reduce(join, g.slots) } : g);
  return { base, state: monday > mondayOf(today) ? { goals: base.goals, next: nextWeekOf(list, today) } : { goals: list, next: base.next } };
}

// A line for each nudge about habit-forming goals (habitNudges), with a button to act on it, or to leave it for today.
function habitLines({ monday, today }, when) {
  const goals = allGoals(), ignored = store.get("prefs")?.ignored || {};
  if (!goals.some(g => !g.met)) return []; // The first step already asks for goals.
  const picked = prioritiesOf(store.get(PRIORITY_KEY), monday);
  // Those among the week's priorities come first.
  const habits = goals.filter(g => !g.met && !g.inactive && isHabitType(g) && goalTarget(g))
    .sort((a, b) => picked.includes(b.id) - picked.includes(a.id));
  const nudges = habitNudges({ habits, monday, back: Math.min(52, weeksOfHistory(store.get(HISTORY_KEY), today) + 1),
    monthly: g => goalTarget(g).per === "month", slotsIn: (id, week) => habitSlots(id, week, today) });
  return nudges.map(n => ({ ...n, key: `habit:${monday}:${n.goal?.id || "new"}` })).filter(n => ignored[n.key] !== today)
    .slice(0, CRITICAL_SHOWN).map(({ kind, goal, week, slots, key }) => {
      const dismiss = button("Not today", () => {
        const prefs = store.get("prefs") || {};
        store.set("prefs", { ...prefs, ignored: { ...prefs.ignored, [key]: today } });
        render();
      }, { ariaLabel: `Not today: ${goal?.name || "a habit-forming goal"}` });
      const line = (text, action) => element("li", {}, element("span", { textContent: text }), action, dismiss);
      if (kind === "create") {
        return line("↻ You have no active habit-forming goal, with a target such as 3 times a week.",
          button("Create goals", () => turnTo("brainstorm"), { className: "primary" }));
      }
      const give = () => button(picked.includes(goal.id) ? "Give it time" : "Make it a priority and give it time", () => {
        prioritize(monday, goal.id, true);
        turnTo("allocate");
      }, { className: "primary" });
      if (kind === "none") return line(`↻ No habit-forming goal is on the calendar ${when}. Put ${goal.name} on it.`, give());
      const month = goalTarget(goal).per === "month" ? `in ${format(monday, { month: "long" })}` : when;
      const repeat = habitRepeat(goal.id, slots, monday, today);
      return line(`↻ Continue ${goal.name}: it has no time ${month}. It last had some in the week of ${format(week, { day: "numeric", month: "short" })}.`,
        repeat ? button("Repeat those hours", () => { keepRough(repeat.base, repeat.state); forceGoalTab(); render(); }, { className: "primary" }) : give());
    });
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
  const urgent = [...criticalLines(plan, when), ...habitLines(plan, when)];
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
