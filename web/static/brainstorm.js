// Brainstorm rough goals, a mode of the Plan page: the calendar shows this week and next week of the goals calendar, and
// sweeping over it paints a goal's hours roughly, three hours at a time, as on the Goals page. The rules of painting, and of next
// week being a copy of this one until it is painted over, are in brainstorm-core.js and weeks-core.js. Runs after plan.js, whose
// `store`, `element`, `button`, `render`, `follow` and the rest it uses, and after goaltab.js, which tells which goals are at risk.

const ROUGH_HOUR = 14; // Height in pixels of an hour of the rough calendar: a cell of three hours is 42.
const ROUGH_DAYS = [1, 2, 3, 4, 5, 6, 0];
let roughBrush = null; // The goal painted with.
let roughErasing = false; // Whether the pointer erases instead.
let roughDraft = null; // { goals, next } as a stroke of paint leaves them, before they are saved.

// The goals and the next-week calendar as saved, or as a stroke of paint leaves them.
const roughState = () => roughDraft || { goals: allGoals(), next: store.get(NEXT_KEY) };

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
      : `Sweep over the calendar to paint “${paintable.find(g => g.id === roughBrush).name}”, three hours at a time, on this week and next. Choose another goal here or on its card. Next week is a copy of this week until you first paint it; after that it is a calendar of its own, which becomes this week's when the week begins. These are the hours you intend: Paint to update goals is for what you did.` })
    : element("p", { className: "muted" }, "You have no goals yet to paint. ", button("Create a goal", () => { showTab("create"); $("goal-name").focus(); }));
  return [eraser, element("div", { className: "break" }), ...swatches, help];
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

// A week of the goals calendar: its days side by side, a row of cells for each three hours.
function roughWeek(week, start, list) {
  const today = todayKey(), used = taken(list), cell = CELL / 60 * ROUGH_HOUR;
  const head = element("div", { className: "line head" }, element("span", { className: "hours" }));
  const hours = element("div", { className: "hours" }, ...Array.from({ length: 1440 / CELL }, (_, c) => element("span", { textContent: timeOf(c * CELL), style: `height:${cell}px` })));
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
  const own = week && roughNextDoc(roughState().next, today);
  const note = week ? (own ? "A calendar of its own." : "A copy of this week until you paint it.") : "";
  const range = `${format(start, { day: "numeric", month: "short" })} to ${format(addDays(start, 6), { day: "numeric", month: "short" })}`;
  return element("section", { className: "rough-week" },
    element("h3", {}, week ? "Next week" : "This week", element("span", { className: "muted", textContent: ` ${range}${note ? `. ${note}` : ""}` })),
    element("div", { className: "timegrid days-7" }, head, element("div", { className: "scroll" }, body)));
}

function roughGrid() {
  const { goals, next } = roughState(), today = todayKey(), monday = mondayOf(today);
  return element("div", { className: `rough${roughErasing ? " erasing" : ""}` },
    ...[0, 1].map(week => roughWeek(week, addDays(monday, week * 7), goalsFor(goals, next, addDays(monday, week * 7), today))));
}

// Draws the two weeks in place of the calendar (renderCalendar in plan.js calls this in the mode).
function renderBrainstorm() {
  scrollKey = "";
  const monday = mondayOf(todayKey());
  $("range").textContent = `This week and next week: ${format(monday, { day: "numeric", month: "short" })} to ${format(addDays(monday, 13), { day: "numeric", month: "short", year: "numeric" })}`;
  $("grid").replaceChildren(roughGrid());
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
    $("grid").replaceChildren(roughGrid());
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
