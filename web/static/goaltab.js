// The goals on the Plan page, brought over from the Goals page: the Goals tab (a card for each goal, with its type, state, target
// and progress, and a search), how far each has got on the Progress tab, and the form for a new goal at the top of the Goals tab. A goal's
// own page on the Goals page keeps the rest (its hours by the clock, web resources, sub-goals, travel, putting it off and the
// reasons it is at risk). Runs after plan.js, whose `store`, `element`, `button`, `tasks`, `render`, `activate` and the rest it uses.
(() => {
  const $g = id => document.getElementById(id);
  const COLOURS = ["#3f5bd9", "#0f8a6a", "#c2571a", "#9b3fc4", "#c4314b", "#7a7a10", "#0b7fa8"];
  const NEEDS = { due: "Due soon", risk: "At risk", plan: "Not on calendar", empty: "Nothing listed", notime: "No hours", stalled: "No progress" };
  const STATES = [["inactive", "Inactive"], ["active", "Active"], ["completed", "Completed"]];
  const stateOf = goal => goal.met ? "completed" : goal.inactive ? "inactive" : "active";
  const goalsPage = document.querySelector(".planner").dataset.goals;
  const routineNow = () => routineOf(store.get("routine"));
  // The goal with the time on its web resources counted among the time worked.
  const withContent = goal => withContentTime([goal], store.get("content-days"))[0];
  const dayText = day => new Date(`${day}T12:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
  const agoText = days => days === 0 ? "today" : days === 1 ? "yesterday" : `${days} days ago`;

  let doomed = null; // The goal whose deletion is being confirmed.
  let forced = false; // Whether the next drawing may replace a box that has the keyboard.
  const risks = new Map();

  // The risk of each goal slipping its day to finish by (goalRisk in routine-core.js), as { status, reasons, ... } or null.
  window.goalRisks = () => {
    const open = allGoals().filter(g => !g.met).map(withContent);
    risks.clear();
    for (const g of open) risks.set(g.id, goalRisk(g, open, tasks, todayKey(), routineNow()));
    return risks;
  };
  const isRisky = goal => risks.get(goal.id)?.status === "risk";

  // The next drawing of the tabs happens even if a box has the keyboard.
  window.forceGoalTab = () => { forced = true; };

  // Saves the goals as they now are, and tells what else needs to know: the changes of the goals' states, the history of the week's
  // calendar, and the extension, which enforces any limits on a goal's hours.
  function keep(before, goals) {
    sendEvents(stateChanges(before, goals));
    store.set(HISTORY_KEY, advance(store.get(HISTORY_KEY), goals, new Date()));
    const sent = store.set("goals", goals);
    sent.then(() => window.postMessage({ from: "minclutter-page", type: "goals" }, location.origin));
    forced = true;
    render();
    return sent;
  }
  function change(id, edit) {
    const before = allGoals(), today = todayKey();
    return keep(before, before.map(g => g.id === id ? edit(g) : g).map(g => track(g, today)));
  }

  // Giving a goal the state it is switched to: an inactive or completed goal gives its hours back, and one made active again gets
  // back those that no other goal has since taken (activate, in plan.js, which does the same for next week's calendar).
  function setState(goal, state) {
    if (state === "active") {
      activate([goal.id]);
      forced = true;
      return render();
    }
    change(goal.id, g => ({ ...g, met: state === "completed", inactive: state === "inactive", metOn: state === "completed" ? todayKey() : null }));
  }

  // A deleted goal's sub-goals move up to the goals it was under. Its tasks and events stay, under no goal.
  function remove(goal) {
    const before = allGoals(), today = todayKey();
    const goals = before.filter(g => g.id !== goal.id).map(g => g.subgoals?.includes(goal.id)
      ? { ...g, subgoals: [...new Set([...g.subgoals.filter(v => v !== goal.id), ...(goal.subgoals || [])])] } : g);
    store.set(HISTORY_KEY, forget(store.get(HISTORY_KEY), goal, today));
    doomed = null;
    if (tasks.some(t => t.goal === goal.id)) {
      store.set("tasks", (store.get("tasks") || []).map(t => t.goal === goal.id ? { ...t, goal: undefined } : t));
      // The plan reads its events again, as it does when another tab changes them.
      dispatchEvent(new CustomEvent("store", { detail: "tasks" }));
    }
    keep(before, goals);
  }

  // ---- A goal's card ----

  function progressSummary(goal) {
    const withTime = withContent(goal);
    const p = goalProgress(withTime, tasks, todayKey());
    const estimate = Number(goal.estimate) > 0 ? goal.estimate * 60 : 0;
    const bar = p.total ? { value: p.done, max: p.total } : estimate && p.minutes ? { value: Math.min(p.minutes, estimate), max: estimate } : null;
    // With no tasks and no time logged, the line already says that nothing is recorded.
    const last = p.last ? `Last progress ${agoText(dayGap(p.last, todayKey()))}.` : p.total || p.minutes ? "Nothing done for it yet." : "";
    // A goal that is complete says how long it took: its hours on the Fine-tune goals calendar.
    const complete = goal.met || p.completion === 100, now = new Date();
    const logged = complete ? `${hoursText1(calendarMinutes(goal, store.get(HISTORY_KEY), allGoals(), store.get(ACTUAL_KEY),
      (p.completion === 100 ? goal.completionOn : goal.metOn) || todayKey(), todayKey(), now.getHours() * 60 + now.getMinutes()))} h spent. `
      : p.total && p.minutes ? `${hoursText1(p.minutes)} h logged. ` : "";
    return { p, bar, text: `${progressText(p, goal)} ${logged}${last}`.trim() };
  }

  // The slider on which the user says how complete a goal is, as on the goal's page (goals.js).
  function completionSlider(goal) {
    const { p } = progressSummary(goal);
    const value = p.completion ?? 0;
    const slider = element("input", { type: "range", min: 0, max: 100, step: 5, value, ariaLabel: `Completion of ${goal.name}` });
    const said = element("output", { textContent: p.completion === null ? "not set" : `${value}%` });
    slider.oninput = () => { said.textContent = `${slider.value}%`; };
    slider.onchange = () => { slider.blur(); change(goal.id, g => ({ ...g, completion: Number(slider.value), completionOn: todayKey() })); };
    return element("label", { className: "completion" }, "Completion ", slider, said);
  }

  // A goal's progress: a line, and a bar (not where its slider is); and how far the calendar is towards its target, if it has one.
  function progressLine(goal, slid = false) {
    const { bar, text } = progressSummary(goal);
    const target = targetProgress(goal);
    return element("div", { className: "card-progress" }, element("span", { className: "muted", textContent: text }),
      ...(slid ? [completionSlider(goal)] : bar ? [element("progress", { value: bar.value, max: bar.max, ariaLabel: `Progress on ${goal.name}` })] : []),
      ...(target ? [element("span", { className: "muted", textContent: target.text }),
        element("progress", { className: "target-bar", value: target.value, max: target.max, ariaLabel: `Calendar towards the target for ${goal.name}` })] : []));
  }

  // Whether a goal is being worked on: it is active and has hours on the calendar, or anything has been done for it.
  const workedOn = goal => { const { p } = progressSummary(goal); return p.days.size > 0 || p.done > 0 || (!goal.inactive && goal.slots.some(s => s.end > s.start)); };

  // The hours the goal has this week, and next week.
  function hoursLine(goal) {
    const said = minutes => minutes ? `${+(minutes / 60).toFixed(2)} h` : "no hours";
    const today = todayKey();
    const next = goalsFor(allGoals(), store.get(NEXT_KEY), nextMondayOf(today), today).find(g => g.id === goal.id);
    return `${said(roughMinutes(goal))} this week · ${said(next ? roughMinutes(next) : 0)} next week`;
  }

  const targetProblem = unit => unit === "times" ? "Times must be a whole number, at most 24 a day, 168 a week or 744 a month." : "At most 24 hours a day, 168 a week or 744 a month.";

  // The goal's target, set on its card: saved as soon as a part is changed (an empty amount takes it away). The part changed has its
  // border flash green once the server has it, red if it couldn't be saved.
  function targetRow(goal) {
    const t = goalTarget(goal), { units, pers } = targetChoices(goal);
    const amount = element("input", { type: "number", min: 0.25, max: 744, step: 0.25, value: t?.amount ?? "", placeholder: "none", ariaLabel: `Target for ${goal.name}: how much` });
    const unit = element("select", { ariaLabel: `Target for ${goal.name}: times or hours` }, ...units.map(v => new Option(v, v, false, (t?.unit ?? "times") === v)));
    const per = element("select", { ariaLabel: `Target for ${goal.name}: how often` },
      ...pers.map(v => new Option(`a ${v}`, v, false, (t?.per ?? "week") === v)));
    for (const [name, node] of Object.entries({ amount, unit, per })) {
      node.dataset.target = name;
      node.onchange = () => {
        const next = { amount: Number(amount.value), unit: unit.value, per: per.value };
        const clearing = amount.value.trim() === "";
        if (clearing && !t) return;
        amount.setCustomValidity(clearing || goalTarget({ ...goal, target: next }) ? "" : targetProblem(next.unit));
        if (!amount.reportValidity()) return;
        change(goal.id, g => ({ ...g, target: clearing ? undefined : next })).then(() => flashField(goal.id, `[data-target="${name}"]`));
      };
    }
    return element("div", { className: "card-target" }, element("span", { className: "muted", textContent: "Target" }), amount, unit, per);
  }

  // Flashes the border of a field of a goal's card: green once it is saved, red if it couldn't be.
  function flashField(id, part) {
    // The card was drawn afresh, so the field is found again.
    const again = [...document.querySelectorAll("#tab-goals li.goal")].find(n => n.dataset.id === id)?.querySelector(part);
    if (!again) return;
    again.classList.remove("flash-saved", "flash-failed");
    void again.offsetWidth; // so that the flash starts over
    again.classList.add($g("store-warning") ? "flash-failed" : "flash-saved");
  }

  // Whether time spent on the goal can be entered on a timesheet (timesheet.js), as on the goal's page.
  function timesheetSwitch(goal) {
    const box = element("input", { type: "checkbox", role: "switch", checked: Boolean(goal.timesheet), ariaLabel: `Keep a timesheet for ${goal.name}` });
    box.onchange = () => change(goal.id, g => ({ ...g, timesheet: box.checked })).then(() => flashField(goal.id, ".card-timesheet"));
    return element("label", { className: "switch small card-timesheet" }, "Keep a timesheet", box);
  }

  // Shows which state a goal is in; pressing another part switches to it.
  const stateBand = goal => element("div", { className: "state-band", role: "group", ariaLabel: `State of ${goal.name}` },
    ...STATES.map(([state, label]) => {
      const on = state === stateOf(goal);
      const part = button(label, () => { if (!on) setState(goal, state); });
      part.setAttribute("aria-pressed", on);
      return part;
    }));

  // Chooses what kind of goal it is.
  function typeSelect(goal) {
    const select = element("select", { ariaLabel: `Type of ${goal.name}`, className: "type-select" }, ...GOAL_TYPES.map(t => new Option(t, t, false, t === typeOf(goal))));
    select.onchange = () => change(goal.id, g => ({ ...g, type: select.value })).then(() => flashField(goal.id, ".type-select"));
    return select;
  }

  const finishLine = goal => element("span", { className: isLate(goal, new Date()) ? "late" : "muted", textContent: finishText(goal, new Date()) });

  // A goal past its end date and not completed can be put off, as on the Shepherds page (dueIn and withDue in aims-core.js).
  const deferButtons = goal => isLate(goal, new Date()) ? ["week", "month"].map(span => button(`Defer a ${span}`,
    () => change(goal.id, g => withDue(g, dueIn(todayKey(), span), todayKey())), { title: `End date: ${dueIn(todayKey(), span)}` })) : [];

  // Asks before a goal is deleted.
  const confirmDelete = goal => element("span", { className: "confirm", role: "alert" },
    element("span", { textContent: `Delete ${goal.name} and its hours?` }),
    button("Delete", () => remove(goal), { className: "danger" }),
    button("Cancel", () => { doomed = null; forced = true; render(); }));

  // Marks the cards that can be clicked to choose the goal to paint with, in Rough-schedule goals, and the one chosen.
  window.markBrushCards = () => {
    const paintable = new Set(typeof allocating !== "undefined" && allocating ? roughPaintable().map(g => g.id) : []);
    for (const item of document.querySelectorAll("#tab-goals li.goal")) {
      const brush = paintable.has(item.dataset.id);
      item.classList.toggle("pickable", brush);
      item.classList.toggle("current", brush && item.dataset.id === roughBrush && !roughErasing);
    }
  };

  function card(goal) {
    const risky = isRisky(goal);
    const item = element("li", { className: `item goal${risky ? " at-risk" : ""}` });
    item.dataset.id = goal.id;
    item.style.setProperty("--c", goal.colour);
    // While allocating time, a click on the card chooses the goal to paint with.
    item.onclick = event => {
      if (!item.classList.contains("pickable") || event.target.closest("a, button, details, select, input, label, .confirm")) return;
      roughBrush = goal.id;
      roughErasing = false;
      render();
    };
    const advice = goal.met || goal.inactive ? null : goalCheckin(withContent(goal), tasks, todayKey(), routineNow(), undefined, allGoals().filter(g => !g.met).map(withContent));
    const resting = !goal.met && goal.pausedUntil > todayKey();
    const name = element("a", { className: "name", href: `${goalsPage}#${goal.id}`, textContent: goal.name, title: `Details of ${goal.name}, on the Goals page` });
    const remover = button("✕", () => { doomed = goal.id; forced = true; render(); }, { className: "close", title: "Delete", ariaLabel: `Delete ${goal.name}` });
    item.append(element("span", { className: "thumb", ariaHidden: "true" }, element("span", { className: "letter", textContent: goal.met ? "✓" : [...goal.name][0].toUpperCase() })),
      element("div", { className: "row" }, name, remover),
      element("span", { className: "muted", textContent: hoursLine(goal) }),
      goal.met ? element("span", { className: "muted", textContent: typeOf(goal) }) : typeSelect(goal),
      ...(finishText(goal, new Date()) ? [finishLine(goal)] : []),
      ...(isLate(goal, new Date()) ? [element("span", { className: "actions" }, ...deferButtons(goal))] : []),
      ...(!goal.met && takesTarget(goal) ? [targetRow(goal)] : []),
      progressLine(goal),
      timesheetSwitch(goal),
      ...(risky ? [element("span", { className: "risk-badge", textContent: "⚠ At risk", title: risks.get(goal.id).reasons.join(" ") })] : []),
      ...(advice && advice.kind !== "risk" ? [element("span", { className: "late needs", textContent: NEEDS[advice.kind], title: advice.text })] : []),
      ...(resting ? [element("span", { className: "muted needs", textContent: `Resting until ${dayText(goal.pausedUntil)}` })] : []),
      stateBand(goal));
    if (doomed === goal.id) item.append(confirmDelete(goal));
    return item;
  }

  // Shows only the cards whose goal's name or type (Work, Study...) has what is typed in the search box, or whose
  // state (active, inactive, completed) begins with it, in any letter case. ("active" must not find the inactive.)
  function search() {
    const wanted = $g("goal-search").value.trim().toLowerCase();
    const shown = { "risk-list": 0, "goal-list": 0, "idle-list": 0, "done-list": 0 };
    let found = 0;
    for (const item of document.querySelectorAll("#risk-list > li, #goal-list > li, #idle-list > li, #done-list > li")) {
      const goal = allGoals().find(g => g.id === item.dataset.id);
      item.hidden = !(stateOf(goal).startsWith(wanted) || [goal.name, typeOf(goal)].some(text => text.toLowerCase().includes(wanted)));
      if (!item.hidden) { found++; shown[item.parentElement.id]++; }
    }
    $g("at-risk").hidden = !shown["risk-list"];
    $g("worked").hidden = !shown["goal-list"];
    $g("not-started").hidden = !shown["idle-list"];
    $g("finished").hidden = !shown["done-list"];
    $g("no-match").hidden = !wanted || found > 0;
  }
  $g("goal-search").oninput = search;

  // How far each goal has got, for the Progress tab.
  function progressList() {
    const goals = inGoalOrder(allGoals());
    $g("no-progress").hidden = goals.length > 0;
    $g("progress-list").replaceChildren(...goals.map(goal => {
      const item = element("li", { className: "item goal" }, element("strong", { textContent: goal.name }), progressLine(goal, !goal.met));
      item.style.setProperty("--c", goal.colour);
      return item;
    }));
  }

  // Draws the tab that is showing, if it is one of these. Not while a box in it has the keyboard, unless the change was made there.
  window.renderGoalTab = () => {
    const now = forced;
    forced = false;
    if (tab !== "goals" && tab !== "progress") return;
    const typing = $g(`tab-${tab}`).contains(document.activeElement) && /^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement.tagName);
    if (typing && !now) return;
    window.goalRisks();
    if (tab === "progress") return progressList();
    const goals = inGoalOrder(allGoals()), open = goals.filter(g => !g.met), atRisk = open.filter(isRisky), rest = open.filter(g => !isRisky(g));
    // Goals that have been worked on come first, then those not yet worked on.
    const worked = rest.filter(workedOn);
    $g("no-goals").hidden = goals.length > 0;
    $g("risk-list").replaceChildren(...atRisk.map(card));
    $g("goal-list").replaceChildren(...worked.map(card));
    $g("idle-list").replaceChildren(...rest.filter(g => !worked.includes(g)).map(card));
    $g("done-list").replaceChildren(...goals.filter(g => g.met).map(card));
    search();
    markBrushCards();
  };

  // A new goal is inactive until it is given hours (painting it, or the Goals page, makes it active).
  // The Goals tab has a New goal form, and so does Create goals; below each is a line saying what was made.
  for (const form of [$g("new-goal"), $g("brainstorm-new")]) form.onsubmit = event => {
    event.preventDefault();
    const input = form.querySelector("input");
    const name = input.value.trim();
    if (!name) return;
    const before = allGoals();
    const colour = COLOURS.find(c => !before.some(g => !g.met && g.colour === c)) ?? COLOURS[before.length % COLOURS.length];
    const goal = { id: crypto.randomUUID(), name, colour, type: "Work", met: false, inactive: true, slots: [] };
    input.value = "";
    $g("goal-search").value = ""; // so that the new goal's card is seen
    keep(before, [...before, goal]);
    // Only priority goals are given time in Rough-schedule goals, so choosing it as one comes first.
    form.nextElementSibling.replaceChildren(`Made “${name}”. It is not active until it has hours. `, button("Prioritize it", () => setMode("prioritize")));
  };

  addEventListener("store", event => { if (event.detail === "content-time" || event.detail === "content-days") window.renderGoalTab(); });
})();
