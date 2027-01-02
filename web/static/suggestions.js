// What the Goal Shepherd suggests today, and the row that shows each suggestion, for the Shepherds page (aims.js) and
// the popups (suggestionpopup.js). First come events and to-dos of the last week that are over and not marked done, then
// what aims-core.js suggests for the goals, then what the daily check-in would say. Needs plan-core.js, weeks-core.js,
// routine-core.js, actual-core.js, timeline-core.js, aims-core.js and weekplan-core.js. The step of planning the week comes
// before all of these, and the rest are in the order they depend on one another (inDependencyOrder in aims-core.js).
const shepherdSuggestions = (() => {
  const h = (tag, props = {}, ...kids) => { const node = Object.assign(document.createElement(tag), props); node.append(...kids); return node; };
  const press = (textContent, onclick, props = {}) => h("button", { type: "button", textContent, onclick, ...props });
  const OVERDUE_DAYS = 7;
  const goalsNow = () => store.get("goals") || [];
  const tasksNow = () => (store.get("tasks") || []).map(t => upgrade(t, () => crypto.randomUUID()));
  const say = day => dateOf(day).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });

  // The pages show their lists again.
  function saveTasks(next) {
    store.set("tasks", next);
    dispatchEvent(new CustomEvent("store", { detail: "tasks" }));
  }
  const change = (id, edit) => saveTasks(tasksNow().map(t => t.id === id ? edit(t) : t));

  // What is over and not marked done, the latest first.
  function overdue(date) {
    const today = keyOf(date), minute = date.getHours() * 60 + date.getMinutes();
    const evening = timeMinutes(routineOf(store.get("routine")).eveningPopupAt || DEFAULT_ROUTINE.eveningPopupAt);
    return dueOn(tasksNow(), `${addDays(today, -OVERDUE_DAYS)} 00:00`, `${today} ${timeOf(minute)}`, evening).map(entry => {
      const { task, place, kind } = entry;
      const day = place?.date ?? task.due, time = place ? place.time : task.dueTime;
      // It moves to today if it would not be over by now, else to tomorrow.
      const end = time ? minutesOf(time) + (place?.length || 0) : evening;
      const to = day < today && end > minute ? today : addDays(today, 1);
      return { key: `undone:${task.id}:${day}`, entry, to, at: `${day} ${time || ""}`,
        title: task.title.split("\n")[0], when: `${kind === "todo" ? "To finish by" : "On"} ${say(day)}${time ? ` ${time}` : ""}` };
    }).sort((a, b) => b.at.localeCompare(a.at));
  }

  // The goals with hours on a day, each with that day's slots only.
  function goalsOn(day, today) {
    const weekday = weekdayOf(day);
    return goalsForAlarms(goalsNow(), store.get(NEXT_KEY), store.get("actuals"), day, today).filter(g => !g.met && !g.inactive)
      .map(g => ({ id: g.id, slots: g.slots.filter(s => s.day === weekday && s.end > s.start) })).filter(g => g.slots.length);
  }

  const timedOn = today => day => new Set(goalsOn(day, today).map(g => g.id));

  // The share of a day's waking hours, from waking to bed time, that goals fill.
  const filledOn = today => day => {
    const life = lifeOf(store.get("routine"), store.get("shifts"), mondayOf(day)).filter(d => d.date === day);
    return wakingCover(joinedSlots(goalsOn(day, today).flatMap(g => g.slots)), life) ?? 0;
  };

  // What the Task Shepherd's aims say: how much of the goals' time today, and of the priority goals' time tomorrow, has
  // tasks on the calendar. Done tasks count, as they were planned for that time.
  function taskShepherd(today) {
    const tomorrow = addDays(today, 1);
    const picked = prioritiesOf(store.get(PRIORITY_KEY), mondayOf(tomorrow));
    const on = (day, wanted) => ({ slots: goalsOn(day, today).filter(wanted).flatMap(g => g.slots),
      tasks: dayPlan(tasksNow(), day).filter(o => o.time).map(o => ({ start: minutesOf(o.time), end: minutesOf(o.time) + (o.length || 60) })) });
    return taskAims(today, { today: on(today, () => true), next: on(tomorrow, g => picked.includes(g.id)) });
  }

  // The goals with the hours they have in a week, those adjusted on the Plan page included.
  function weekOf(monday, today) {
    const days = Array.from({ length: 7 }, (_, i) => addDays(monday, i)).map(day => ({ weekday: weekdayOf(day),
      goals: goalsForAlarms(goalsNow(), store.get(NEXT_KEY), store.get("actuals"), day, today) }));
    return inGoalOrder(goalsNow()).map(goal => ({ ...goal, slots: days.flatMap(d => d.goals.find(g => g.id === goal.id)?.slots.filter(s => s.day === d.weekday) || []) }));
  }

  // Ignores a suggestion for the rest of the day; it may come again the next. Kept with the account, so that it holds on
  // every device. Only today's are kept.
  function ignore(key) {
    const today = keyOf(new Date()), prefs = store.get("prefs") || {};
    const ignored = Object.fromEntries(Object.entries(prefs.ignored || {}).filter(([, day]) => day === today));
    store.set("prefs", { ...prefs, ignored: { ...ignored, [key]: today } });
    dispatchEvent(new CustomEvent("store", { detail: "prefs" }));
  }

  // { status, suggestions }, as aimsToday gives them, with the rest added.
  function all(date = new Date()) {
    const today = keyOf(date);
    const { status, suggestions } = aimsToday({ goals: inGoalOrder(goalsNow()), chosen: store.get(PRIORITY_KEY), today, timedOn: timedOn(today), filledOn: filledOn(today),
      weeks: [weekOf(mondayOf(today), today), weekOf(nextMondayOf(today), today)] });
    // What the daily check-in would say: days to finish by that are near, goals at risk or stalled, and the like.
    for (const { goal, kind, text } of goalCheckins(goalsNow(), tasksNow(), today, routineOf(store.get("routine")))) {
      if (goal.due && goal.due < today && (kind === "due" || kind === "risk")) continue; // already asked to defer it
      if (kind === "plan" && suggestions.some(s => s.aim === "habits" && s.goalId === goal.id)) continue; // already asked for
      suggestions.push({ key: `check:${goal.id}:${kind}`, title: text, to: "goals", goalId: goal.id });
    }
    const taskSide = routineOf(store.get("routine")).taskShepherdOn === false ? { status: "", suggestions: [] } : taskShepherd(today);
    const late = overdue(date);
    if (routineOf(store.get("routine")).taskShepherdOn !== false) {
      // Not those listed already as unfinished, nor one added from a suggestion that is still here to be seen.
      const listed = new Set([...late.map(s => s.entry.task.id)]), here = new Set(suggestions.map(s => s.key));
      const waiting = tasksNow().filter(t => isTodo(t) && !t.done && !listed.has(t.id) && !here.has(t.suggestion))
        .map(t => ({ id: t.id, title: t.title.split("\n")[0], goalId: goalsNow().some(g => g.id === t.goal) ? t.goal : undefined }));
      taskSide.suggestions.push(...todoAims(today, waiting));
    }
    // The step of planning the week comes first, and what it says is not said again below.
    const monday = planningMonday(tasksNow(), today, date.getHours() * 60 + date.getMinutes());
    const plan = weekPlan({ goals: goalsNow(), next: store.get(NEXT_KEY), actuals: store.get("actuals"), chosen: store.get(PRIORITY_KEY), tasks: tasksNow(), monday, today, atRisk: atRiskIds(today) });
    const routine = routineOf(store.get("routine"));
    const stepOn = plan.step && routine[plan.step === "tasks" ? "taskShepherdOn" : "goalShepherdOn"] !== false;
    const first = stepOn ? [{ key: `week:${monday}:${plan.step}`, aim: plan.step === "tasks" ? "tasks" : "priority", to: "week",
      title: stepText(plan, monday > today ? "next week" : "this week") }] : [];
    const said = s => stepOn && monday <= today && ((plan.step === "priorities" && s.key.startsWith("priority:")) ||
      (plan.step === "hours" && s.key.startsWith("work:") && plan.missing.some(g => g.id === s.goalId)));
    // Time-critical goals that are not priorities of that week are put forward.
    const urgent = routine.goalShepherdOn === false ? [] : plan.critical.slice(0, 3).map(g => ({ key: `critical:${monday}:${g.id}`, aim: "priority", to: "priorities",
      goalId: g.id, week: monday, title: `Make ${g.name} a priority ${monday > today ? "next week" : "this week"}: it is ${criticalText(g, today, atRiskIds(today))}` }));
    const found = [...first, ...inDependencyOrder([...late, ...urgent, ...taskSide.suggestions, ...suggestions.filter(s => !said(s))])];
    const ignored = store.get("prefs")?.ignored || {};
    return { status: { ...status, tasks: taskSide.status }, suggestions: found.filter(s => ignored[s.key] !== today) };
  }

  function addTask(s) {
    saveTasks([...tasksNow(), { id: crypto.randomUUID(), title: s.title, repeat: "once", length: 30, due: null, dueTime: null, done: false, places: [],
      suggestion: s.key, ...(s.goalId ? { goal: s.goalId } : {}) }]);
  }

  async function setDue(id, span, told) {
    const today = keyOf(new Date()), due = dueIn(today, span);
    const goals = goalsNow().map(g => g.id === id ? withDue(g, due, today) : g);
    const sent = store.set("goals", goals);
    told(`${goals.find(g => g.id === id).name} now ends on ${new Date(`${due}T12:00`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric" })}.`);
    dispatchEvent(new CustomEvent("store", { detail: "goals" }));
    await sent;
    // The extension is told, so that it has the goals as they now are.
    window.postMessage({ from: "minclutter-page", type: "goals" }, location.origin);
  }

  const LINKS = { plan: ["Open the plan", () => "/plan/"], goals: ["Open the goal", id => id ? `/goals/#${encodeURIComponent(id)}` : "/goals/"],
    priorities: ["Prioritize goals", () => "/plan/#prioritize"],
    week: ["Do this now", () => "/plan/#plan-week"] };

  // A line asking for a goal's end date, with the goal's name as a link to it: the parts to show in its place, for a
  // suggestion or a task made from one. Null for any other line, or once the line no longer ends with the goal's name.
  function titleParts(key, title, goalId) {
    const named = key?.startsWith("due:") && goalsNow().find(g => g.id === key.slice(4))?.name;
    if (!named || !title.endsWith(named)) return null;
    // Tasks added earlier were worded without "the goal".
    const before = title === `Set an end date for ${named}` ? "Set an end date for the goal " : title.slice(0, -named.length);
    return [before, h("a", { href: LINKS.goals[1](key.slice(4)), textContent: named,
      onclick: () => document.getElementById("suggestion-popup")?.close() })];
  }

  // "told" is given a line to show when a goal's end date is changed.
  function row(s, told = () => {}) {
    const item = (name, ...actions) => h("li", { className: "item" }, ...name, h("span", { className: "actions" }, ...actions));
    const name = h("span", { className: "name", textContent: s.title });
    const linked = titleParts(s.key, s.title, s.goalId);
    if (linked) name.replaceChildren(...linked);
    // Every suggestion has the same three on the left: a link to where it is dealt with, the task list and Ignore. What
    // else can be done with it comes after them.
    const link = (to, goalId) => h("a", { href: LINKS[to][1](goalId), textContent: to === "goals" && !goalId ? "Open your goals" : LINKS[to][0] });
    const task = s.entry?.task, goalId = task ? goalsNow().find(g => g.id === task.goal)?.id : s.goalId;
    // An unfinished event or to-do, and a to-do that is waiting for a time, are on the list already.
    const listed = task?.id ?? s.todo ?? tasksNow().find(t => t.suggestion === s.key && !t.done)?.id;
    // Followed from a popup, which would otherwise stay over the page when that is the Plan page already.
    const away = () => document.getElementById("suggestion-popup")?.close();
    const actions = [
      ...(task || s.todo ? [link("goals", goalId)] : LINKS[s.to] ? [link(s.to, goalId)] : []),
      listed ? h("a", { href: `/plan/#task=${encodeURIComponent(listed)}`, textContent: "On your task list ✓", onclick: away })
        : press("Add to task list", () => addTask(s)),
      press("Ignore", () => ignore(s.key), { title: "Not again today", ariaLabel: `Ignore for today: ${s.title}` }),
    ];
    if (task) {
      const { place } = s.entry;
      actions.push(press("Done", () => change(task.id, t => withDone(t, place?.id, place?.date, true)), { className: "primary" }),
        press(`Move to ${s.to === keyOf(new Date()) ? "today" : "tomorrow"}`, () => change(task.id, t => deferred(t, s.entry, s.to))));
      return item([name, h("small", { className: "muted", textContent: s.when })], ...actions);
    }
    // One with no time yet: the Plan page opens with it picked up, to be put where it is clicked.
    if (s.todo) {
      actions.push(h("a", { href: `/plan/#insert=${encodeURIComponent(s.todo)}`, textContent: "Put on calendar", onclick: away }));
    }
    // One click makes a time-critical goal a priority.
    if (s.week) {
      actions.push(press("Make it a priority", () => {
        store.set(PRIORITY_KEY, withPriority(store.get(PRIORITY_KEY), s.week, s.goalId, true));
        dispatchEvent(new CustomEvent("store", { detail: PRIORITY_KEY }));
      }, { className: "primary" }));
    }
    // One click gives the goal an end date, or a later one.
    if (s.aim === "late" || s.key.startsWith("due:")) {
      for (const span of ["week", "month"]) {
        const text = s.aim === "late" ? `Defer a ${span}` : `In a ${span}`;
        actions.push(press(text, () => setDue(s.goalId, span, told), { title: `End date: ${dueIn(keyOf(new Date()), span)}` }));
      }
    }
    return item([name], ...actions);
  }

  return { all, row, titleParts };
})();
