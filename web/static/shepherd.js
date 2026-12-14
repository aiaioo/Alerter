// The Shepherd page: a clock, and the steps of getting ready with the one in
// progress marked and counted down. Opened when an alarm sounds. The routine is
// kept in the user's account (store.js); its rules are in routine-core.js.

const pad2 = n => String(n).padStart(2, "0");
const hhmm = m => `${pad2(Math.floor(m / 60) % 24)}:${pad2(m % 60)}`;
const countdown = seconds => {
  const s = Math.max(0, Math.ceil(seconds));
  return [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60].map(pad2).join(":");
};

$("s-heard").onclick = () => { window.heardAlarm(); draw(); };
$("s-defer").onclick = async () => { await window.deferAlarm(); draw(); };

// The day is sixteen cells of an hour and a half (half an eighth). The one we are in is
// blown up to fill a tall cell: half-hours down the side, the getting-ready steps shaded
// in (as on the calendar), the wake-up and bed lines, and the red line for now. The strip
// above it shows the sixteen, with the current one shaded.
const EIGHTH = 90, PX_PER_MIN = 6;
const EVENING_FROM = 17 * 60; // minutes: from when the evening begins, the Shepherd page tells of the night ahead
const DONE_SHOWN = 15; // minutes that "The steps are done" stays, once the last step ends
let drawnEighth = "";

// What else is on today, as { start, end, kind, label, colour }: the hours given to goals,
// the travel they need (before and after), and the calendar's timed events.
// The goals with the hours the Plan page shows for today (painted over, or delayed here).
const goalsToday = now => goalsForAlarms(store.get("goals") || [], store.get(NEXT_KEY), store.get("actuals"), keyOf(now), keyOf(now));

function otherThings(now) {
  const key = keyOf(now), weekday = now.getDay();
  const goals = goalsToday(now).filter(g => !g.met && !g.inactive);
  const hours = goals.flatMap(goal => goal.slots.filter(s => s.day === weekday)
    .map(s => ({ start: s.start, end: s.end, kind: "goal-hours", label: goal.name, colour: goal.colour })));
  const travel = travelBands(goals, weekday).map(t => ({ start: t.start, end: t.end, kind: "travel-hours", label: t.label, colour: t.goal.colour }));
  const tasks = (store.get("tasks") || []).map(t => upgrade(t, () => crypto.randomUUID()));
  const events = dayPlan(tasks, key).filter(o => o.time && !o.done)
    .map(o => ({ start: minutesOf(o.time), end: minutesOf(o.time) + o.length, kind: "event-hours", label: `${o.time} ${o.task.title.split("\n")[0]}` }));
  return [...hours, ...travel, ...events].sort((a, b) => a.start - b.start || b.end - a.end);
}

// Today's events and goals for the checklist: { start, end, label, done (0 to 1), colour }.
// An event is done when it has been ticked off on the plan. A goal has no ticks, so how
// far it is done is how much of its hours today have gone by.
function todayList(now) {
  const key = keyOf(now), weekday = now.getDay();
  const minutes = now.getHours() * 60 + now.getMinutes() + now.getSeconds() / 60;
  const goals = goalsToday(now).filter(g => !g.met && !g.inactive).map(goal => {
    const slots = goal.slots.filter(s => s.day === weekday);
    if (!slots.length) return null;
    const total = slots.reduce((sum, s) => sum + s.end - s.start, 0);
    const spent = slots.reduce((sum, s) => sum + Math.max(0, Math.min(s.end, minutes) - s.start), 0);
    return { start: Math.min(...slots.map(s => s.start)), end: Math.max(...slots.map(s => s.end)), label: goal.name, done: total ? spent / total : 0, colour: goal.colour };
  }).filter(Boolean);
  const tasks = (store.get("tasks") || []).map(t => upgrade(t, () => crypto.randomUUID()));
  const events = dayPlan(tasks, key).filter(o => o.time).map(o => ({ start: minutesOf(o.time), end: minutesOf(o.time) + o.length,
    label: o.task.title.split("\n")[0], done: o.done ? 1 : 0, event: true }));
  return [...goals, ...events].sort((a, b) => a.start - b.start || b.end - a.end);
}

// The day's goals and its events, each in a list of its own (the events are those the wake-up alarm tells of,
// and those already done are ticked).
function drawToday(now) {
  const all = todayList(now);
  drawList("s-today", all.filter(item => !item.event));
  drawList("s-events", all.filter(item => item.event));
}

// Today's birthdays and anniversaries, as cards at the top of the clock display.
const OCCASION_GLYPHS = { birthday: "🎂", anniversary: "💍" };
function drawOccasions(now) {
  const key = keyOf(now);
  const today = (store.get("occasions") || []).filter(r => nextOccasionDay(r, key) === key);
  const years = r => (r.year ? Number(key.slice(0, 4)) - r.year : 0);
  $("s-occasions").hidden = !today.length;
  $("s-occasions").replaceChildren(...today.map(r => {
    const dead = r.what === "death";
    const text = dead ? "Death anniversary" : r.kind === "birthday" ? "Birthday" : "Wedding anniversary";
    const age = years(r) > 0 ? ` · ${r.kind === "birthday" ? "turns" : "year"} ${years(r)}` : "";
    return element("li", { className: `occasion-card ${r.kind}` },
      element("span", { className: "glyph", ariaHidden: "true", textContent: dead ? "🕯️" : OCCASION_GLYPHS[r.kind] }),
      element("strong", { textContent: r.name }),
      element("span", { textContent: `${text} today${age}` }));
  }));
}

// Events a few days off, below them.
function drawUpcoming(now) {
  const routine = routineOf(store.get("routine"));
  const soon = upcomingWarnings(store.get("tasks") || [], keyOf(now), o => farWarned(routine, o.task, o.date, o.time));
  $("s-upcoming").hidden = !soon.length;
  $("s-upcoming").replaceChildren(...soon.map(o => element("li", { className: "occasion-card" },
    element("span", { className: "glyph", ariaHidden: "true", textContent: "⏳" }),
    element("strong", { textContent: (o.task.title || "An event").split("\n")[0] }),
    element("span", { textContent: `In ${o.days} days · ${dateOf(o.date).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" })}${o.time ? `, ${o.time}` : ""}` }))));
}

function drawList(id, list) {
  $(id).previousElementSibling.hidden = !list.length;
  $(id).replaceChildren(...list.map(item => {
    const percent = Math.floor(item.done * 100);
    const mark = percent >= 100 ? "✓" : item.event ? "" : percent > 0 ? `${percent}%` : "";
    const li = element("li", { className: `step ${percent >= 100 ? "done" : percent > 0 ? "current" : "later"}` },
      element("strong", { textContent: item.label }),
      element("span", { textContent: `${hhmm(item.start)} to ${hhmm(item.end)}${mark ? ` ${mark}` : ""}` }));
    if (item.colour) li.style.borderLeft = `6px solid ${item.colour}`;
    return li;
  }));
}

// Things that overlap share the width, side by side: each gets { lane, of }.
function sideBySide(list) {
  const placed = [];
  let cluster = [], ends = [], until = 0;
  const close = () => { cluster.forEach(c => c.of = ends.length); cluster = []; ends = []; };
  for (const item of list) {
    if (item.start >= until) close();
    let lane = ends.findIndex(e => e <= item.start);
    if (lane < 0) lane = ends.length;
    ends[lane] = item.end;
    until = Math.max(until, item.end);
    const entry = { item, lane };
    cluster.push(entry);
    placed.push(entry);
  }
  close();
  return placed;
}

function drawEighth(routine, times, state, now) {
  const minutes = now.getHours() * 60 + now.getMinutes() + now.getSeconds() / 60;
  const from = Math.floor(minutes / EIGHTH) * EIGHTH, to = from + EIGHTH;
  const box = $("s-eighth");
  const others = otherThings(now).filter(o => o.start < to && o.end > from);
  const key = JSON.stringify([from, times.steps.map(s => [s.name, s.start, s.end]), times.wake, routine.bed, state.phase === "step" ? state.index : state.phase, others]);
  if (key !== drawnEighth) {
    drawnEighth = key;
    const top = m => (Math.min(Math.max(m, from), to) - from) * PX_PER_MIN;
    const kids = [];
    for (let m = from; m < to; m += 30) {
      const tick = element("div", { className: `tick${m % 60 ? " half" : ""}` });
      tick.style.top = `${top(m)}px`;
      tick.append(element("span", { textContent: hhmm(m) }));
      kids.push(tick);
    }
    times.steps.forEach((step, i) => {
      if (step.end <= from || step.start >= to) return;
      const band = element("div", { className: `routine-hours band${state.phase === "step" && state.index === i ? " current" : ""}` });
      band.style.top = `${top(step.start)}px`;
      band.style.height = `${top(step.end) - top(step.start)}px`;
      band.append(element("strong", { textContent: step.name }), ` ${hhmm(step.start)} to ${hhmm(step.end)}`);
      kids.push(band);
    });
    // The steps take the left of the cell, and everything else the right; with no steps
    // in this stretch, everything else has the whole width.
    const hasSteps = times.steps.some(s => s.end > from && s.start < to);
    box.style.setProperty("--steps", hasSteps ? 0.42 : 0);
    for (const { item, lane, of } of sideBySide(others)) {
      const node = element("div", { className: `${item.kind} other`, title: item.label }, element("span", { textContent: item.label }));
      node.style.top = `${top(item.start)}px`;
      node.style.height = `${top(item.end) - top(item.start) - 1}px`;
      if (item.colour) node.style.setProperty("--c", item.colour);
      node.style.setProperty("--lane", lane);
      node.style.setProperty("--of", of);
      kids.push(node);
    }
    const line = (m, text, bed) => {
      if (m < from || m >= to) return;
      const l = element("div", { className: `life-line${bed ? " bed" : ""}` });
      l.style.top = `${top(m)}px`;
      l.append(element("span", { textContent: text }));
      kids.push(l);
    };
    line(times.wake, `Wake ${hhmm(times.wake)}`);
    line(timeMinutes(routine.bed), `Bed ${hhmm(timeMinutes(routine.bed))}`, true);
    kids.push(element("div", { className: "now", id: "s-now" }));
    box.replaceChildren(...kids);

    $("s-days").replaceChildren(...Array.from({ length: 1440 / EIGHTH }, (_, i) =>
      element("span", { className: i * EIGHTH === from ? "here" : "", textContent: i % 2 ? ":30" : pad2(i * EIGHTH / 60) })));
  }
  $("s-now").style.top = `${(minutes - from) * PX_PER_MIN}px`;
}

// The alarms of a day, from the routine, the goals' hours (and the next day's, for the night) and the calendar.
function alarmsOn(dayKey) {
  const today = keyOf(new Date());
  const goals = day => goalsForAlarms(store.get("goals") || [], store.get(NEXT_KEY), store.get("actuals"), day, today);
  const tasks = (store.get("tasks") || []).map(t => upgrade(t, () => crypto.randomUUID()));
  return alarmsFor(dayKey, routineOf(store.get("routine")), goals(dayKey), tasks, shiftOf(store.get("shifts"), dayKey), goals(addDays(dayKey, 1)));
}

function draw() {
  const now = new Date();
  const weekday = now.getDay();
  // What was deferred today puts the wake-up, and the steps after it, later.
  const shift = shiftOf(store.get("shifts"), keyOf(now));
  const routine = withShift(routineOf(store.get("routine")), weekday, shift);
  const seconds = now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds();
  const times = stageTimes(routine, weekday);
  const state = morningState(routine, weekday, seconds);

  $("s-clock").textContent = `${pad2(now.getHours())}:${pad2(now.getMinutes())}:${pad2(now.getSeconds())}`;
  $("s-date").textContent = now.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  drawEighth(routine, times, state, now);
  drawToday(now);
  drawOccasions(now);
  drawUpcoming(now);
  $("s-kind").textContent = times.kind === "off" ? "Holiday morning" : "Working-day morning";

  if (state.phase === "before") {
    $("s-status").textContent = `Wake-up is at ${hhmm(times.wake)}`;
    $("s-count").textContent = countdown(state.wait);
  } else if (state.phase === "step") {
    const step = times.steps[state.index];
    $("s-status").textContent = `Now: ${step.name}`;
    $("s-count").textContent = countdown(state.left);
  } else {
    // The steps being done is said for a while, and then it is gone.
    const gone = seconds >= (times.ready + DONE_SHOWN) * 60;
    $("s-status").textContent = gone ? "" : times.kind === "off" ? "The steps are done." : "The steps are done. Time to leave for work!";
    $("s-count").textContent = "";
  }

  // Each step, with its times; the one under way is marked, those over are ticked.
  $("s-steps").replaceChildren(...times.steps.map((step, i) => {
    const mark = state.phase === "after" || (state.phase === "step" && i < state.index) ? "done"
      : state.phase === "step" && i === state.index ? "current" : "later";
    const li = document.createElement("li");
    li.className = `step ${mark}`;
    if (mark === "current") li.setAttribute("aria-current", "step");
    const when = `${hhmm(step.start)} to ${hhmm(step.end)}`;
    li.append(Object.assign(document.createElement("strong"), { textContent: step.name }),
      Object.assign(document.createElement("span"), { textContent: mark === "done" ? `${when} ✓` : when }));
    return li;
  }));

  // What sounds next today, from the routine and the goals' hours.
  const next = alarmsOn(keyOf(now)).find(a => a.at * 60 > seconds);
  $("s-next").textContent = next ? `Next alarm: ${hhmm(next.at)}, ${next.text}` : "No more alarms today.";

  // The night warning, from the evening (or when it is due, if that is earlier) until you wake: after midnight, last evening's.
  const tonight = alarmsOn(keyOf(now)).find(a => a.id.startsWith("night"));
  const last = seconds < times.wake * 60 ? alarmsOn(addDays(keyOf(now), -1)).find(a => a.id.startsWith("night")) : null;
  const night = tonight && seconds >= Math.min(tonight.at, EVENING_FROM) * 60 ? tonight : last;
  $("s-night").hidden = !night;
  if (night) $("s-night").textContent = night.text;

  const lock = lockWindow(routine, weekday);
  $("s-lock").hidden = !lock;
  if (lock) $("s-lock").textContent = seconds >= lock.until * 60 ? "Other sites are open." : `Other sites stay closed until ${hhmm(lock.until)} (needs the browser extension).`;
  const delay = nextDelay(now);
  $("s-delay-goal").hidden = !delay;
  if (delay) $("s-delay-goal").textContent = `Delay ${delay.name} (${hhmm(delay.start)}) by ${DELAY_GOAL} minutes`;
  $("s-delay-note").hidden = !delay;
  if (delay) $("s-delay-note").textContent = "For when you are in the flow: what is under way carries on, and the next goal starts later.";
  // Large and first, for as long as an alarm is ringing.
  $("s-heard").hidden = !window.alarmRinging();
  const kind = window.alarmRinging() ? window.deferrable() : "";
  $("s-defer").hidden = !kind;
  if (kind) $("s-defer").textContent = `Defer ${DEFER_MINUTES} minutes`;
}

// "Delay next goal": in the flow of the goal under way, its time is made longer: the next goal starts
// 30 minutes later (the Plan page's hours for today are painted so), and the goal under way, or nothing
// if none was, goes on for those minutes. The alarms follow, as they follow the Plan page.
const DELAY_GOAL = 30;
function nextDelay(now) {
  const key = keyOf(now), week = mondayOf(key);
  const actuals = store.get("actuals") || {};
  const intended = intendedNow(store.get("goal-history"), goalsFor(store.get("goals") || [], store.get(NEXT_KEY), key, key), week, key);
  const have = actualOf(actuals, week, intended);
  const found = delayNext(have.slots, weekdayOf(key), now.getHours() * 60 + now.getMinutes(), DELAY_GOAL);
  return found && { ...found, actuals, week, intended, name: have.goals[found.goalId]?.name || "the next goal" };
}

$("s-delay-goal").onclick = async () => {
  const now = new Date(), found = nextDelay(now);
  if (!found) return;
  const names = Object.fromEntries((store.get("goals") || []).map(g => [g.id, { name: g.name, colour: g.colour }]));
  const next = paintWeek(found.actuals, found.week, found.intended, found.changes, names, lifeOf(store.get("routine"), store.get("shifts"), found.week));
  if (next !== found.actuals) await store.set("actuals", next);
  draw();
};

addEventListener("store", event => { if (event.detail === "routine" || event.detail === "shifts" || event.detail === "goals" || event.detail === "tasks" || event.detail === "actuals" || event.detail === "occasions") draw(); });
setInterval(draw, 1000);
draw();
