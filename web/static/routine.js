// The Waker Shepherd's daily routine, on the Shepherd page: when to wake (on working days and on
// holidays), the steps of getting ready, bed time and warnings before a goal, each
// with a sound. Kept in the user's account (store.js) as "routine"; its rules are
// in routine-core.js. Edits are a draft until "Save routine" is pressed.

const $ = id => document.getElementById(id);
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const WEEK = [1, 2, 3, 4, 5, 6, 0];

function element(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}
const button = (text, onclick, props = {}) => element("button", { type: "button", textContent: text, onclick, ...props });

// What is on the card is a draft until "Save routine" is pressed.
let routine = routineOf(store.get("routine"));
let unsaved = false;
// Which morning is being edited: a working day's, or a holiday's.
let editing = "work";
const morning = () => editing === "off" ? routine.off : routine;

// A change to the draft: the card is drawn again if it must show something new.
function saveRoutine(render = false) {
  unsaved = true;
  if (render) drawRoutine();
  else showRoutineState();
}

function showRoutineState() {
  const state = $("routine-state");
  if (!state) return;
  $("routine-total").textContent = `Getting ready: ${readyMinutes(morning())} minutes after waking`;
  state.textContent = unsaved ? "You have unsaved changes." : "All changes are saved.";
  state.className = unsaved ? "late" : "muted";
  $("routine-discard").hidden = !unsaved;
}

function commitRoutine() {
  store.set("routine", routine);
  unsaved = false;
  showRoutineState();
  $("routine-state").textContent = "Saved.";
}

// A choice of sound, with a button to hear it.
function soundSelect(label, value, text, set) {
  const select = element("select", { ariaLabel: label }, ...SOUNDS.map(([v, name]) => new Option(name, v, false, v === value)));
  select.onchange = () => set(select.value);
  const hear = button("Hear", () => playAlarm(select.value, typeof text === "function" ? text() : text), { ariaLabel: `Hear ${label}` });
  return element("span", { className: "sound" }, select, hear);
}

// Whether an alarm repeats every 30 seconds until you say you heard it, for up to 10 minutes.
const repeatBox = (label, checked, set) => switchBox("Repeat until I say I heard it", checked, set, { ariaLabel: `Repeat until I say I heard it: ${label}` });

function timeInput(label, value, set) {
  const input = element("input", { type: "time", value, required: true, ariaLabel: label });
  input.onchange = () => { if (input.value) set(input.value); };
  return input;
}

function stageCard(stage, i) {
  const m = morning();
  const name = element("input", { value: stage.name, required: true, ariaLabel: `Step ${i + 1} name` });
  name.onchange = () => { m.stages[i].name = name.value.trim() || stage.name; saveRoutine(); };
  const minutes = element("input", { type: "number", min: 1, max: 240, value: stage.minutes, ariaLabel: `Step ${i + 1} minutes` });
  minutes.onchange = () => { m.stages[i].minutes = Math.max(1, Number(minutes.value) || 1); saveRoutine(); };
  const say = element("input", { value: stage.say || "", placeholder: "What to say (optional)", ariaLabel: `What step ${i + 1} says` });
  say.onchange = () => { m.stages[i].say = say.value.trim() || undefined; saveRoutine(); };
  const remove = button("✕", () => { m.stages.splice(i, 1); saveRoutine(true); }, { title: `Remove step ${i + 1}`, ariaLabel: `Remove step ${i + 1}, ${stage.name}` });
  const sound = soundSelect(`sound for step ${i + 1}`, stage.sound, () => stageText(m.stages[i]), v => { m.stages[i].sound = v; saveRoutine(); });
  return element("li", { className: "stage" },
    element("div", { className: "stage-head" }, element("strong", { textContent: `Step ${i + 1}` }), name, remove),
    element("div", { className: "stage-row" }, element("label", {}, "Takes ", minutes, " min"), sound),
    repeatBox(`step ${i + 1}`, stage.repeat, v => { m.stages[i].repeat = v; saveRoutine(); }),
    say);
}

// Draws the card. The saved routine is shown again unless there are unsaved changes.
function drawRoutine() {
  if (!unsaved) routine = routineOf(store.get("routine"));
  const m = morning();
  const row = (label, ...parts) => element("div", { className: "routine-row" }, element("span", { textContent: label }), ...parts);
  const kinds = [["work", "Working days"], ["off", "Holidays"]];
  const band = element("div", { className: "state-band", role: "group", ariaLabel: "Which mornings to edit" },
    ...kinds.map(([kind, label]) => {
      const part = button(label, () => { editing = kind; drawRoutine(); });
      part.setAttribute("aria-pressed", kind === editing);
      return part;
    }));
  const holidays = element("div", { className: "holiday-days" }, element("p", { className: "muted", textContent: "Holidays are:" }),
    ...WEEK.map(d => switchBox(DAYS[d], routine.offDays.includes(d), on => {
      routine.offDays = on ? [...new Set([...routine.offDays, d])] : routine.offDays.filter(v => v !== d);
      saveRoutine(true);
    })));
  const warn = element("input", { type: "number", min: 0, max: 180, value: routine.warnMinutes, ariaLabel: "Minutes of warning before a goal" });
  warn.onchange = () => { routine.warnMinutes = Math.max(0, Number(warn.value) || 0); saveRoutine(); };
  $("routine").replaceChildren(
    element("h2", { textContent: "Daily routine" }),
    element("p", { className: "muted", textContent: "Change anything below, then press Save routine at the bottom. Wake and bed times are drawn as lines on the calendars. Alarms never sound during a meeting." }),
    switchBox("Sound alarms", routine.enabled, v => { routine.enabled = v; saveRoutine(); }, { small: false }),
    switchBox("Allow only this site until I am ready for work", routine.lockUntilReady,
      v => { routine.lockUntilReady = v; saveRoutine(); }, { small: false }),
    element("p", { className: "muted", textContent: "On working days, from waking until the steps are over or you press \"I'm ready for work\". Needs the browser extension." }),
    holidays, band,
    row("Wake up", timeInput("Wake up time", m.wake, v => { m.wake = v; saveRoutine(); }),
      soundSelect("wake-up sound", m.wakeSound, () => `It's ${spokenTime(m.wake)}. Wake up!`, v => { m.wakeSound = v; saveRoutine(); })),
    repeatBox("wake up", m.wakeRepeat, v => { m.wakeRepeat = v; saveRoutine(); }),
    element("h3", { id: "routine-total" }),
    element("ul", { className: "items stages" }, ...m.stages.map(stageCard)),
    button("Add a step", () => { m.stages.push({ name: "New step", minutes: 10, sound: "voice" }); saveRoutine(true); }),
    row("Go to bed", timeInput("Bed time", routine.bed, v => { routine.bed = v; saveRoutine(); }),
      soundSelect("bed-time sound", routine.bedSound, "Time to go to bed", v => { routine.bedSound = v; saveRoutine(); })),
    repeatBox("bed time", routine.bedRepeat, v => { routine.bedRepeat = v; saveRoutine(); }),
    row("Warn before a goal", element("span", {}, warn, " min"), soundSelect("warning sound", routine.warnSound, "Your goal starts in 10 minutes", v => { routine.warnSound = v; saveRoutine(); })),
    repeatBox("goal warnings", routine.warnRepeat, v => { routine.warnRepeat = v; saveRoutine(); }),
    element("div", { className: "routine-save" },
      button("Save routine", commitRoutine, { id: "routine-save", className: "primary" }),
      button("Discard changes", () => { unsaved = false; drawRoutine(); }, { id: "routine-discard" }),
      element("span", { id: "routine-state", role: "status" })));
  showRoutineState();
}

addEventListener("store", event => { if (event.detail === "routine") drawRoutine(); });
drawRoutine();
