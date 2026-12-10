// The Shepherd page: a clock, and the steps of getting ready with the one in
// progress marked and counted down. Opened when an alarm sounds. The routine is
// kept in the user's account (store.js); its rules are in routine-core.js.

const pad2 = n => String(n).padStart(2, "0");
const hhmm = m => `${pad2(Math.floor(m / 60) % 24)}:${pad2(m % 60)}`;
const countdown = seconds => {
  const s = Math.max(0, Math.ceil(seconds));
  return [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60].map(pad2).join(":");
};
const readyKey = () => `shepherd-ready ${keyOf(new Date())}`;

$("s-heard").onclick = () => { window.heardAlarm(); draw(); };

$("s-ready").onclick = () => {
  window.heardAlarm();
  localStorage.setItem(readyKey(), "1");
  // The extension, if there is one, lets other sites open again.
  window.postMessage({ from: "minclutter-page", type: "ready" }, location.origin);
  draw();
};

function draw() {
  const now = new Date();
  const routine = routineOf(store.get("routine"));
  const weekday = now.getDay(), seconds = now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds();
  const times = stageTimes(routine, weekday);
  const state = morningState(routine, weekday, seconds);
  const ready = !!localStorage.getItem(readyKey());

  $("s-clock").textContent = `${pad2(now.getHours())}:${pad2(now.getMinutes())}:${pad2(now.getSeconds())}`;
  $("s-date").textContent = now.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  $("s-kind").textContent = times.kind === "off" ? "Holiday morning" : "Working-day morning";

  if (ready) {
    $("s-status").textContent = "You are ready. Have a good day!";
    $("s-count").textContent = "";
  } else if (state.phase === "before") {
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
    const mark = ready || state.phase === "after" || (state.phase === "step" && i < state.index) ? "done"
      : state.phase === "step" && i === state.index ? "now" : "later";
    const li = document.createElement("li");
    li.className = `step ${mark}`;
    if (mark === "now") li.setAttribute("aria-current", "step");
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
  if (lock) $("s-lock").textContent = ready || seconds >= lock.until * 60 ? "Other sites are open." : `Other sites stay closed until ${hhmm(lock.until)}, or until you press "I'm ready for work" (needs the browser extension).`;
  $("s-ready").disabled = ready;
  // Large and first, for as long as an alarm is ringing.
  $("s-heard").hidden = !window.alarmRinging();
}

addEventListener("store", event => { if (event.detail === "routine" || event.detail === "goals") draw(); });
setInterval(draw, 1000);
draw();
