// Brainstorm rough goals, a mode of the Plan page: the calendar shows this week and next week of the goals calendar, and
// sweeping over it paints a goal's hours roughly, three hours at a time, as on the Goals page. The rules of painting, and of next
// week being a copy of this one until it is painted over, are in brainstorm-core.js and weeks-core.js. Runs after plan.js, whose
// `store`, `element`, `button`, `render`, `follow` and the rest it uses, and after goaltab.js, which tells which goals are at risk.

const ROUGH_HOUR = 64; // Height in pixels of an hour, as in the Plan calendar's day and week views.
const ROUGH_DAYS = [1, 2, 3, 4, 5, 6, 0];
let roughBrush = null; // The goal painted with.
let roughErasing = false; // Whether the pointer erases instead.
let roughWeekShown = 0; // The week on show: 0 is this week, 1 is next week.
let roughDraft = null; // { goals, next } as a stroke of paint leaves them, before they are saved.

// The goals and the next-week calendar as saved, or as a stroke of paint leaves them.
const roughState = () => roughDraft || { goals: allGoals(), next: store.get(NEXT_KEY) };

// The two weeks of the goals calendar, to switch between: this week's, or next week's (the Goals page once had the same two buttons).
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
  return element("div", { className: "mode-switch", role: "group", ariaLabel: "Which week's calendar" }, ...buttons);
}

// The tools in the bar above the calendar: the eraser, then a swatch for each goal that can be painted with.
function roughTools() {
  // Every goal not completed can be painted with, so that a new one is here at once; painting with one that is not active makes it active.
  const paintable = allGoals().filter(g => !g.met);
  if (!paintable.some(g => g.id === roughBrush)) roughBrush = (paintable.find(g => !g.inactive) ?? paintable[0])?.id ?? null;
  // Those at risk come first, marked, since they are the ones that need hours on the calendar.
  const risks = goalRisks();
  const risky = g => risks.get(g.id)?.status === "risk";
  const swatches = [...paintable.filter(risky), ...paintable.filter(g => !risky(g))].map(g => {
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
  const eraser = button("Eraser", () => { roughErasing = true; render(); }, { className: "tool", title: "Clear painted time" });
  eraser.setAttribute("aria-pressed", roughErasing);
  const help = paintable.length
    ? element("p", { className: "muted", textContent: roughErasing ? "Sweep over the calendar to erase hours, three hours at a time."
      : `Sweep over the calendar to paint “${paintable.find(g => g.id === roughBrush).name}”, three hours at a time, on the week shown. Choose another goal here or on its card. Next week is a copy of this week until you first paint it; after that it is a calendar of its own, which becomes this week's when the week begins. These are the hours you intend: Paint to update goals is for what you did.` })
    : element("p", { className: "muted" }, "You have no goals yet to paint. ", button("Create a goal", () => { showTab("create"); $("goal-name").focus(); }));
  return [weekSwitch(), eraser, element("div", { className: "break" }), ...swatches, help];
}

// A goal's hours on a day, as a block over the cells. Hours that overlap (a goal and its sub-goal) sit side by side.
function roughBlock({ item: { goal, slot }, lane, of }) {
  const times = `${timeOf(slot.start)} to ${timeOf(slot.end)}`;
  const node = element("div", { className: "rough-block", title: `${goal.name}, ${times}` }, element("span", { textContent: goal.name }));
  node.style.setProperty("--c", goal.colour);
  node.style.top = `${slot.start / 60 * ROUGH_HOUR}px`;
  node.style.height = `${(slot.end - slot.start) / 60 * ROUGH_HOUR - 1}px`;
  if (of > 1) Object.assign(node.style, { left: `calc(${lane / of * 100}% + 1px)`, right: "auto", width: `calc(${100 / of}% - 4px)` });
  return node;
}

// A week of the goals calendar: its days side by side, the hours down them, in cells of three hours to paint.
function roughWeek(week, start, list) {
  const today = todayKey(), used = taken(list), cell = CELL / 60 * ROUGH_HOUR;
  const head = element("div", { className: "line head" }, element("span", { className: "hours" }));
  const hours = element("div", { className: "hours" }, ...Array.from({ length: 24 }, (_, h) => element("span", { textContent: timeOf(h * 60), style: `height:${ROUGH_HOUR}px` })));
  const body = element("div", { className: "line" }, hours);
  ROUGH_DAYS.forEach((day, i) => {
    const key = addDays(start, i);
    head.append(element("span", { className: `col${key === today ? " is-today" : ""}`, textContent: format(key, { weekday: "short", day: "numeric" }), title: format(key, { dateStyle: "full" }) }));
    const column = element("div", { className: `col times${key === today ? " is-today" : ""}` },
      ...Array.from({ length: 1440 / CELL }, () => element("div", { className: "rough-cell", style: `height:${cell}px` })));
    column.dataset.week = week;
    column.dataset.day = day;
    column.append(...beside(used.filter(s => s.day === day)).map(roughBlock));
    column.onpointerdown = startRough;
    body.append(column);
  });
  return element("div", { className: "timegrid days-7" }, head, element("div", { className: "scroll" }, body));
}

function roughGrid() {
  const { goals, next } = roughState(), today = todayKey(), start = addDays(mondayOf(today), roughWeekShown * 7);
  return element("div", { className: `rough${roughErasing ? " erasing" : ""}` }, roughWeek(roughWeekShown, start, goalsFor(goals, next, start, today)));
}

// Draws the week, keeping how far down the hours are scrolled (they start at seven in the morning).
function drawRough() {
  const top = $("grid").querySelector(".scroll")?.scrollTop ?? 7 * ROUGH_HOUR;
  $("grid").replaceChildren(roughGrid());
  $("grid").querySelector(".scroll").scrollTop = top;
}

// Draws the week in place of the calendar (renderCalendar in plan.js calls this in the mode).
function renderBrainstorm() {
  scrollKey = "";
  const start = addDays(mondayOf(todayKey()), roughWeekShown * 7);
  const note = roughWeekShown ? (roughNextDoc(roughState().next, todayKey()) ? "a calendar of its own" : "a copy of this week until you paint it") : "the weekly template";
  $("range").textContent = `${roughWeekShown ? "Next week" : "This week"}: ${format(start, { day: "numeric", month: "short" })} to ${format(addDays(start, 6), { day: "numeric", month: "short", year: "numeric" })}, ${note}`;
  drawRough();
}

// A stroke of paint: sweeping over the columns paints cells of three hours with the brush, or erases them; shown as it goes, and
// saved (once, as the Goals page does) when the pointer is let go.
function startRough(event) {
  if (event.button !== 0) return;
  const brush = roughErasing ? null : roughBrush;
  if (!roughErasing && !brush) return;
  event.preventDefault();
  const base = { goals: allGoals(), next: store.get(NEXT_KEY) };
  let state = base, last = "";
  const stroke = e => {
    const column = document.elementFromPoint(e.clientX, e.clientY)?.closest(".rough .col.times");
    if (!column?.dataset.day) return;
    const week = Number(column.dataset.week), day = Number(column.dataset.day);
    const cell = cellOf((e.clientY - column.getBoundingClientRect().top) / ROUGH_HOUR * 60);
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

// Saves what a stroke of paint did, as the Goals page saves its own changes: the goals and next week's calendar, the changes of the
// goals' states, the history of the week's calendar, and a log of the days whose hours changed. The extension is told, since it
// enforces any limits on a goal's hours.
function keepRough(base, state) {
  if (state === base) return;
  const today = todayKey(), goals = state.goals.map(g => track(g, today));
  sendEvents(stateChanges(base.goals, goals));
  store.set(HISTORY_KEY, advance(store.get(HISTORY_KEY), goals, new Date()));
  // Next week's hours are logged only once it has a calendar of its own: until then it is a copy of this week's.
  const weeks = [[today, mondayOf(today)], ...(state.next !== base.next ? [[addDays(mondayOf(today), 7), nextMondayOf(today)]] : [])];
  const edits = weeks.map(([key, week]) => goalEdit(roughSlots(goalsFor(base.goals, base.next, key, today)), roughSlots(goalsFor(goals, state.next, key, today)), week)).filter(Boolean);
  if (edits.length) store.set("goal-edits", { edits: [...(store.get("goal-edits")?.edits || []), ...edits].slice(-EDIT_LOG) });
  if (state.next !== base.next) store.set(NEXT_KEY, state.next);
  store.set("goals", goals).then(() => window.postMessage({ from: "minclutter-page", type: "goals" }, location.origin));
}
