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

// The day is eight cells of three hours. The one we are in is blown up to fill a tall
// cell: hours down the side, the getting-ready steps shaded in (as on the calendar), the
// wake-up and bed lines, and the red line for now. The strip above it shows the eight,
// with the current one shaded.
const EIGHTH = 180, PX_PER_MIN = 3;
let drawnEighth = "";

function drawEighth(routine, times, state, now) {
  const minutes = now.getHours() * 60 + now.getMinutes() + now.getSeconds() / 60;
  const from = Math.floor(minutes / EIGHTH) * EIGHTH, to = from + EIGHTH;
  const box = $("s-eighth");
  const key = JSON.stringify([from, times.steps.map(s => [s.name, s.start, s.end]), times.wake, routine.bed, state.phase === "step" ? state.index : state.phase]);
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

    $("s-days").replaceChildren(...Array.from({ length: 8 }, (_, i) =>
      element("span", { className: i * EIGHTH === from ? "here" : "", textContent: `${pad2(i * 3)}` })));
  }
  $("s-now").style.top = `${(minutes - from) * PX_PER_MIN}px`;
}

function draw() {
  const now = new Date();
  const routine = routineOf(store.get("routine"));
  const weekday = now.getDay(), seconds = now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds();
  const times = stageTimes(routine, weekday);
  const state = morningState(routine, weekday, seconds);

  $("s-clock").textContent = `${pad2(now.getHours())}:${pad2(now.getMinutes())}:${pad2(now.getSeconds())}`;
  $("s-date").textContent = now.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  drawEighth(routine, times, state, now);
  $("s-kind").textContent = times.kind === "off" ? "Holiday morning" : "Working-day morning";

  if (state.phase === "before") {
    $("s-status").textContent = `Wake-up is at ${hhmm(times.wake)}`;
    $("s-count").textContent = countdown(state.wait);
  } else if (state.phase === "step") {
    const step = times.steps[state.index];
    $("s-status").textContent = `Now: ${step.name}`;
    $("s-count").textContent = countdown(state.left);
  } else {
    $("s-status").textContent = times.kind === "off" ? "The steps are done." : "The steps are done. Time to leave for work!";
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
  const tasks = (store.get("tasks") || []).map(t => upgrade(t, () => crypto.randomUUID()));
  const next = alarmsFor(keyOf(now), routine, store.get("goals") || [], tasks).find(a => a.at * 60 > seconds);
  $("s-next").textContent = next ? `Next alarm: ${hhmm(next.at)}, ${next.text}` : "No more alarms today.";

  const lock = lockWindow(routine, weekday);
  $("s-lock").hidden = !lock;
  if (lock) $("s-lock").textContent = seconds >= lock.until * 60 ? "Other sites are open." : `Other sites stay closed until ${hhmm(lock.until)} (needs the browser extension).`;
  // Large and first, for as long as an alarm is ringing.
  $("s-heard").hidden = !window.alarmRinging();
}

addEventListener("store", event => { if (event.detail === "routine" || event.detail === "goals") draw(); });
setInterval(draw, 1000);
draw();
