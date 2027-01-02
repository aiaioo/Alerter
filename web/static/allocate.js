// Make time for goals, a mode of the Plan page: the calendar shows this week and next week of the goals calendar, and
// sweeping over it paints a goal's hours roughly, three hours at a time, as on the Goals page. The rules of painting, of carrying
// this week over, and of the weeks, are in allocate-core.js and weeks-core.js. Runs after plan.js, whose
// `store`, `element`, `button`, `render`, `follow` and the rest it uses, and after goaltab.js, which tells which goals are at risk.

const ROUGH_HOUR = 64; // Height in pixels of an hour, as in the Plan calendar's day and week views.
const ROUGH_DAYS = [1, 2, 3, 4, 5, 6, 0];
let roughBrush = null; // The goal painted with.
let roughErasing = false; // Whether the pointer erases instead.
// The week on show: 0 is this week and 1 next week; -1 is last week, and so on back. Weeks gone by are only for looking at.
let roughWeekShown = 0;
let roughDay = Math.max(0, ROUGH_DAYS.indexOf(new Date().getDay())); // The day on show in the Day and Half day views, as a place in ROUGH_DAYS.
let roughHalf = minutesNow() < 720 ? 0 : 720; // Where the Half day view starts: midnight or noon.
let roughDraft = null; // { goals, next } as a stroke of paint leaves them, before they are saved.

// The goals and the next-week calendar as saved, or as a stroke of paint leaves them.
const roughState = () => roughDraft || { goals: allGoals(), next: store.get(NEXT_KEY) };

// The goals of a week gone by, with the hours planned for them then (goal-history), as the goals calendar takes them.
function roughPast(start) {
  return intendedNow(store.get(HISTORY_KEY), [], start, todayKey()).map(g => ({ ...g, slots: g.slots.map(([day, from, to]) => ({ day, start: from, end: to })) }));
}

// The weeks of the goals calendar, to switch between: this week's or next week's, and back a week at a time from there.
function weekSwitch() {
  const monday = mondayOf(todayKey());
  const say = key => format(key, { day: "numeric", month: "short" });
  const buttons = [["This week", 0], ["Next week", 1]].map(([name, week]) => {
    const start = addDays(monday, week * 7);
    const b = button(`${name} (${say(start)} to ${say(addDays(start, 6))})`, () => { roughWeekShown = week; render(); });
    b.setAttribute("aria-pressed", roughWeekShown === week);
    if (roughWeekShown === week) b.className = "primary";
    return b;
  });
  // Back as far as the first week that had hours.
  const back = weeksOfHistory(store.get(HISTORY_KEY), todayKey());
  const turn = (text, by, label, disabled) => button(text, () => { roughWeekShown += by; render(); }, { ariaLabel: label, title: label, disabled });
  const earlier = [turn("‹", -1, "Earlier week", roughWeekShown <= -back)];
  if (roughWeekShown < 0) {
    const start = addDays(monday, roughWeekShown * 7);
    const shown = button(`${roughWeekShown === -1 ? "Last week" : "Week"} (${say(start)} to ${say(addDays(start, 6))})`, () => {}, { className: "primary" });
    shown.setAttribute("aria-pressed", true);
    earlier.push(shown, turn("›", 1, "Later week", false));
  }
  return element("div", { className: "mode-switch", role: "group", ariaLabel: "Which week's calendar" }, ...earlier, ...buttons);
}

// What the view shows: the days (places in ROUGH_DAYS) and the minutes of the day. The Week view is every day, all day; the Day view
// is one day; the Half day view is half of one day.
function roughSpan() {
  if (view === "day") return { days: [roughDay], from: 0, to: 1440 };
  if (view === "half") return { days: [roughDay], from: roughHalf, to: roughHalf + 720 };
  return { days: ROUGH_DAYS.map((_, i) => i), from: 0, to: 1440 };
}

// Which day (and in the Half day view, which half of it) is on show, as the Plan calendar's arrows would choose.
function daySwitch() {
  const start = addDays(mondayOf(todayKey()), roughWeekShown * 7);
  const days = ROUGH_DAYS.map((day, i) => {
    const b = button(format(addDays(start, i), { weekday: "short", day: "numeric" }), () => { roughDay = i; render(); });
    b.setAttribute("aria-pressed", roughDay === i);
    if (roughDay === i) b.className = "primary";
    return b;
  });
  const groups = [element("div", { className: "mode-switch", role: "group", ariaLabel: "Which day" }, ...days)];
  if (view === "half") {
    const halves = [["Midnight to noon", 0], ["Noon to midnight", 720]].map(([name, at]) => {
      const b = button(name, () => { roughHalf = at; render(); });
      b.setAttribute("aria-pressed", roughHalf === at);
      if (roughHalf === at) b.className = "primary";
      return b;
    });
    groups.push(element("div", { className: "mode-switch", role: "group", ariaLabel: "Which half of the day" }, ...halves));
  }
  return groups;
}

// The goals that can be painted with: the priorities of the week on show (modes.js), less those completed.
function roughPaintable() {
  if (roughWeekShown < 0) return [];
  const ids = prioritiesOf(store.get(PRIORITY_KEY), addDays(mondayOf(todayKey()), roughWeekShown * 7));
  return inGoalOrder(allGoals().filter(g => !g.met && ids.includes(g.id)));
}

// The tools above the calendar: the brush, the eraser and a swatch for each goal that can be painted with (in #brush-tools), and in the bar the rest.
function roughTools() {
  // Painting with a goal that is not active makes it active.
  const paintable = roughPaintable();
  if (!paintable.some(g => g.id === roughBrush)) roughBrush = (paintable.find(g => !g.inactive) ?? paintable[0])?.id ?? null;
  // A week gone by has nothing to paint with.
  if (roughWeekShown < 0) {
    $("brush-tools").replaceChildren();
    return [...(view === "week" ? [] : daySwitch()), element("p", { className: "muted",
      textContent: "A week gone by can be looked at, not changed. These are the hours as planned; what you did is in Adjust time for goals." })];
  }
  // Those at risk (first, in the standard order) are marked, since they are the ones that need hours on the calendar.
  const risks = goalRisks();
  const risky = g => risks.get(g.id)?.status === "risk";
  const swatches = paintable.map(g => {
    const b = button(risky(g) ? `⚠ ${g.name}` : g.name, () => { roughBrush = g.id; roughErasing = false; render(); },
      { className: `swatch round${g.inactive ? " inactive" : ""}${risky(g) ? " risky" : ""}`,
        title: g.inactive ? `Paint with ${g.name} (not active yet: painting makes it active)` : `Paint with ${g.name}` });
    if (risky(g)) b.title += `. At risk of missing its deadline: ${risks.get(g.id).reasons.join(" ")}`;
    b.style.setProperty("--c", g.colour);
    b.classList.toggle("viewable", viewableToday(g));
    if (viewableToday(g)) b.title += " (its content is viewable today)";
    b.setAttribute("aria-pressed", !roughErasing && g.id === roughBrush);
    return b;
  });
  const eraser = button("Eraser", () => { roughErasing = true; render(); }, { className: "tool erases", title: "Clear painted time" });
  eraser.setAttribute("aria-pressed", roughErasing);
  const undo = button("Undo", undoRough, { className: "tool undoes", id: "rough-undo", title: "Take back the last stroke of paint", disabled: !roughStrokes().length });
  if (flashed === undo.id) undo.classList.add("flash");
  flashed = null;
  // With no priority goal to paint with, the brush leads to where they are chosen.
  // It is the priorities of the week on show that are wanted, not this week's as on entering the mode.
  const choose = () => { setMode("prioritize"); priorityWeek = roughWeekShown; render(); };
  const brushTool = button("Paint goals roughly", () => { if (!paintable.length) return choose(); roughErasing = false; render(); }, { className: "paint-glow paints",
    title: paintable.length ? "Paint goals into the calendar, three hours at a time" : "Choose priority goals to paint with first" });
  brushTool.setAttribute("aria-pressed", !roughErasing);
  const ask = "Prioritize at least 3 goals by painting them into the calendar for the coming week.";
  const how = roughErasing ? "Sweep over the calendar to erase hours, three hours at a time."
    : `Sweep over the calendar to paint “${paintable.find(g => g.id === roughBrush)?.name}”, three hours at a time.`;
  const carry = roughWeekShown === 1 && carryDue(store.get(NEXT_KEY), todayKey());
  const where = roughWeekShown ? ` The coming week starts empty${carry ? ": to repeat this week's hours, click “Carry over this week's goals”" : ""}.` : "";
  const help = paintable.length
    ? element("p", { className: "muted" }, element("strong", { textContent: ask }), ` ${how}${where}`)
    : element("p", { className: "muted" }, element("strong", { textContent: ask }), ` You have no priority goals for ${roughWeekShown ? "next" : "this"} week to paint. `,
      button("Choose them in Prioritize goals", choose));
  // The brush and the eraser, and below them the goals, are just above the calendar's heading, beside the goal's capsule.
  $("brush-tools").replaceChildren(brushTool, eraser, undo, ...(swatches.length ? [element("div", { className: "break" }), ...swatches] : []));
  return [...(carry ? [carryButton()] : []), ...(view === "week" ? [] : daySwitch()), help];
}

// Copies this week's hours into next week, on request only (offered as carryDue says).
function carryButton() {
  const base = { goals: allGoals(), next: store.get(NEXT_KEY) };
  const state = carryOver(base.goals, base.next, todayKey());
  return button("Carry over this week's goals", () => { keepRough(base, state); forceGoalTab(); render(); },
    { disabled: state.next === base.next, title: state.next === base.next ? "This week has no hours to carry over" : "Copy this week's goal hours to next week" });
}

// A goal's hours on a day, as a block over the cells. Hours that overlap (a goal and its sub-goal) sit side by side.
function roughBlock({ item: { goal, slot }, lane, of }, from, to) {
  const top = Math.max(slot.start, from), bottom = Math.min(slot.end, to);
  if (bottom <= top) return null;
  const times = `${timeOf(slot.start)} to ${timeOf(slot.end)}`;
  const node = element("div", { className: `rough-block${goal.timesheet ? " keeps-time" : ""}`, title: `${goal.name}, ${times}${goal.timesheet ? ", keeps a timesheet" : ""}` },
    element("span", { textContent: goal.name }));
  node.style.setProperty("--c", goal.colour);
  node.style.top = `${(top - from) / 60 * ROUGH_HOUR}px`;
  node.style.height = `${(bottom - top) / 60 * ROUGH_HOUR - 1}px`;
  if (of > 1) Object.assign(node.style, { left: `calc(${lane / of * 100}% + 1px)`, right: "auto", width: `calc(${100 / of}% - 4px)` });
  return node;
}

// A week of the goals calendar: its days side by side, the hours down them, in cells of three hours to paint.
function roughWeek(week, start, list, { days, from, to }) {
  const today = todayKey(), used = taken(list), cell = CELL / 60 * ROUGH_HOUR;
  const head = element("div", { className: "line head" }, element("span", { className: "hours" }));
  const hours = element("div", { className: "hours" }, ...Array.from({ length: (to - from) / 60 }, (_, h) => element("span", { textContent: timeOf(from + h * 60), style: `height:${ROUGH_HOUR}px` })));
  const body = element("div", { className: "line" }, hours);
  days.forEach(i => {
    const day = ROUGH_DAYS[i];
    const key = addDays(start, i);
    head.append(element("span", { className: `col${key === today ? " is-today" : ""}`, textContent: format(key, { weekday: "short", day: "numeric" }), title: format(key, { dateStyle: "full" }) }));
    const column = element("div", { className: `col times${key === today ? " is-today" : ""}` },
      ...Array.from({ length: (to - from) / CELL }, () => element("div", { className: "rough-cell", style: `height:${cell}px` })));
    column.dataset.week = week;
    column.dataset.day = day;
    column.dataset.from = from;
    column.append(...beside(used.filter(s => s.day === day)).map(item => roughBlock(item, from, to)).filter(Boolean));
    if (week >= 0) column.onpointerdown = startRough;
    body.append(column);
  });
  return element("div", { className: `timegrid days-${days.length}` }, head, sideGrip(), element("div", { className: "scroll" }, body));
}

function roughGrid() {
  const { goals, next } = roughState(), today = todayKey(), start = addDays(mondayOf(today), roughWeekShown * 7);
  const past = roughWeekShown < 0;
  return element("div", { className: `rough${past ? " past" : roughErasing ? " erasing" : ""}` },
    roughWeek(roughWeekShown, start, past ? roughPast(start) : goalsFor(goals, next, start, today), roughSpan()));
}

let roughScrolled = null; // The view whose hours are drawn.

// Draws the week, keeping how far down the hours are scrolled (they start at seven in the morning).
function drawRough() {
  // A view just opened starts at seven in the morning, or at the top of half a day; after that the hours stay where they were scrolled.
  const top = roughScrolled === view ? $("grid").querySelector(".scroll")?.scrollTop : (view === "half" ? 0 : 7 * ROUGH_HOUR);
  const across = $("grid").querySelector(".scroll")?.scrollLeft;
  roughScrolled = view;
  // Which week is chosen just above its calendar.
  $("grid").replaceChildren(weekSwitch(), roughGrid());
  Object.assign($("grid").querySelector(".scroll"), { scrollTop: top ?? 0, scrollLeft: across ?? 0 });
}

// Draws the week in place of the calendar (renderCalendar in plan.js calls this in the mode).
function renderAllocate() {
  scrollKey = "";
  const start = addDays(mondayOf(todayKey()), roughWeekShown * 7);
  const note = roughWeekShown < 0 ? (roughPast(start).length ? "as planned" : "nothing was planned")
    : roughWeekShown ? (nextPlanned(roughState().next, todayKey()) ? "as planned" : "nothing planned yet") : "the present week";
  const shown = view === "week" ? `${format(start, { day: "numeric", month: "short" })} to ${format(addDays(start, 6), { day: "numeric", month: "short", year: "numeric" })}`
    : format(addDays(start, roughDay), { weekday: "long", day: "numeric", month: "long" }) + (view === "half" ? (roughHalf ? ", noon to midnight" : ", midnight to noon") : "");
  const name = { "-1": "Last week", 0: "This week", 1: "Next week" }[roughWeekShown] || "Earlier week";
  $("range").textContent = `${name}: ${shown}, ${note}`;
  drawRough();
}

// A stroke of paint: sweeping over the columns paints cells of three hours with the brush, or erases them; shown as it goes, and
// saved (once, as the Goals page does) when the pointer is let go.
function startRough(event) {
  if (event.button !== 0) return;
  const brush = roughErasing ? null : roughBrush;
  if ((!roughErasing && !brush) || warnedOfPaint(event)) return;
  event.preventDefault();
  const base = { goals: allGoals(), next: store.get(NEXT_KEY) };
  let state = base, last = "";
  const stroke = e => {
    const column = document.elementFromPoint(e.clientX, e.clientY)?.closest(".rough .col.times");
    if (!column?.dataset.day) return;
    const week = Number(column.dataset.week), day = Number(column.dataset.day);
    const cell = cellOf(Number(column.dataset.from) + (e.clientY - column.getBoundingClientRect().top) / ROUGH_HOUR * 60);
    if (`${week} ${day} ${cell}` === last) return;
    last = `${week} ${day} ${cell}`;
    state = paintRough(state.goals, state.next, todayKey(), week, brush, day, cell);
    roughDraft = state;
    drawRough();
  };
  stroke(event);
  follow(stroke, ok => {
    roughDraft = null;
    if (ok) keepRough(base, state);
    // The goals' cards change with their hours (and a goal may have become active), even if a box in them has the keyboard.
    forceGoalTab();
    render();
  });
}

// The strokes that can be taken back are saved, in the "rough-undo" document, newest last:
// { strokes: [{ week, at, goals: [[id, { slots, inactive, met }]], next? }] }: the goals a stroke changed as they were before it, and
// next week's calendar if it changed that. Only this week's strokes count, "next week" meaning another week after that,
// and only those made since the mode was switched to (modeSince, plan.js).
const ROUGH_UNDO_KEY = "rough-undo";
const roughStrokes = () => (store.get(ROUGH_UNDO_KEY)?.strokes || []).filter(s => s.week === mondayOf(todayKey()) && s.at >= modeSince);
const hoursState = g => ({ slots: g.slots, inactive: g.inactive, met: g.met });

// What a stroke that left "state" of "base" needs to be taken back, or null if it changed nothing.
function roughStroke(base, state) {
  const after = new Map(state.goals.map(g => [g.id, JSON.stringify(hoursState(g))]));
  const goals = base.goals.filter(g => after.has(g.id) && after.get(g.id) !== JSON.stringify(hoursState(g))).map(g => [g.id, hoursState(g)]);
  const nextChanged = JSON.stringify(state.next) !== JSON.stringify(base.next);
  if (!goals.length && !nextChanged) return null;
  return { week: mondayOf(todayKey()), at: Date.now(), goals, ...(nextChanged ? { next: base.next ?? null } : {}) };
}

// Takes the newest stroke back: the goals it changed get the hours and the state they had before it. The others stay as they are.
function undoRough() {
  const strokes = roughStrokes(), stroke = strokes.pop();
  if (!stroke) return;
  const was = new Map(stroke.goals);
  const base = { goals: allGoals(), next: store.get(NEXT_KEY) };
  const goals = base.goals.map(g => was.has(g.id) ? { ...g, ...was.get(g.id) } : g);
  keepRough(base, { goals, next: "next" in stroke ? stroke.next : base.next }, true);
  store.set(ROUGH_UNDO_KEY, { strokes });
  flashed = "rough-undo";
  forceGoalTab();
  render();
}

// Saves what a stroke of paint did, as the Goals page saves its own changes: the goals and next week's calendar, the changes of the
// goals' states, the history of the week's calendar, and a log of the days whose hours changed. The extension is told, since it
// enforces any limits on a goal's hours.
function keepRough(base, state, undoing = false) {
  if (state === base) return;
  const stroke = !undoing && roughStroke(base, state);
  if (stroke) store.set(ROUGH_UNDO_KEY, { strokes: [...roughStrokes(), stroke].slice(-UNDO_STEPS) });
  const today = todayKey(), goals = state.goals.map(g => track(g, today));
  sendEvents(stateChanges(base.goals, goals));
  store.set(HISTORY_KEY, advance(store.get(HISTORY_KEY), goals, new Date()));
  // Next week's hours are logged only once it has a calendar of its own: until then it is a copy of this week's.
  const weeks = [[today, mondayOf(today)], ...(state.next !== base.next ? [[addDays(mondayOf(today), 7), nextMondayOf(today)]] : [])];
  const edits = weeks.map(([key, week]) => goalEdit(roughSlots(goalsFor(base.goals, base.next, key, today)), roughSlots(goalsFor(goals, state.next, key, today)), week)).filter(Boolean);
  if (edits.length) store.set("goal-edits", { edits: [...(store.get("goal-edits")?.edits || []), ...edits].slice(-EDIT_LOG) });
  if (state.next !== base.next) store.set(NEXT_KEY, state.next);
  // A week that has been adjusted takes the change in its own copy too.
  let actuals = store.get(ACTUAL_KEY);
  for (const [key, week] of weeks) {
    const record = actuals?.[week];
    if (!record) continue;
    const kept = followPlan(record, goalsFor(base.goals, base.next, key, today), goalsFor(goals, state.next, key, today));
    if (kept !== record) actuals = { ...actuals, [week]: kept };
  }
  if (actuals) store.set(ACTUAL_KEY, actuals);
  store.set("goals", goals).then(() => window.postMessage({ from: "minclutter-page", type: "goals" }, location.origin));
}
