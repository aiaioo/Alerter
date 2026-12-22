// The Waker Shepherd's wake routine, on the Shepherd page: when to wake (on working days and on
// holidays), the steps of getting ready, bed time and warnings before a goal, each
// with a sound. Kept in the user's account (store.js) as "routine"; its rules are
// in routine-core.js. Every Shepherd's card saves a field as soon as it is changed (saveFields).

const $ = id => document.getElementById(id);
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const WEEK = [1, 2, 3, 4, 5, 6, 0];

function element(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}
const button = (text, onclick, props = {}) => element("button", { type: "button", textContent: text, onclick, ...props });

// The field last changed on any of the cards: found again by its card, its label and which of
// that label it is, since saving may draw the card again.
let touched = null;
const cardFields = card => [...card.querySelectorAll("input, select")];
const fieldLabel = node => node.getAttribute("aria-label") || node.closest("label")?.textContent || "";
function noteField(event) {
  const node = event.target, card = node.closest?.("section.card");
  if (!card?.id) return;
  const label = fieldLabel(node);
  touched = { card: card.id, label, nth: cardFields(card).filter(n => fieldLabel(n) === label).indexOf(node) };
}
addEventListener("input", noteField, true);
addEventListener("change", noteField, true);
addEventListener("click", event => { if (event.target.closest?.("button")) touched = null; }, true);

// Saves the routine, then flashes the field that was changed: green once the server has it, red
// if it couldn't be saved (store.js says why). The browser extension is told, so that its alarms
// are up to date at once.
async function saveFields(value) {
  const field = touched;
  touched = null;
  await store.set("routine", value);
  const failed = Boolean(document.getElementById("store-warning"));
  if (!failed) window.postMessage({ from: "minclutter-page", type: "goals" }, location.origin);
  let node = field && cardFields(document.getElementById(field.card)).filter(n => fieldLabel(n) === field.label)[field.nth];
  // A switch is small, so its whole line flashes.
  if (node?.type === "checkbox") node = node.closest("label");
  if (!node) return;
  node.classList.remove("flash-saved", "flash-failed");
  void node.offsetWidth; // so that the flash starts over
  node.classList.add(failed ? "flash-failed" : "flash-saved");
}

let routine = routineOf(store.get("routine"));
// The fields of the other Shepherds' cards (sleepshepherd.js, goalshepherd.js, eventshepherd.js).
const OTHER_SHEPHERDS = ["bed", "bedSound", "bedRepeat", "bedName", "bedSay", "bedMinutes", "sleepBefore", "sleepAfter", "warnMinutes", "warnAgain", "warnSound", "warnRepeat",
  "eventEarlyMinutes", "eventWarnMinutes", "eventWarnAgain", "eventWarnSound", "eventWarnRepeat", "nightWarnMinutes",
  "goalCheckOn", "goalLeaveOn", "goalStartOn", "wakeEventsOn", "endOfDayOn", "morningPopupAfter", "eveningPopupAt", "eveningNoticeAt", "eveningFrom", "goalCheckAt", "goalCheckSound", "goalDueDays", "goalStallDays", "goalStallDaysTimed", "goalStartMinutes",
  "goalShepherdOn", "taskShepherdOn", "wakerShepherdOn", "sleepShepherdOn"];
// Which morning is being edited: a working day's, or a holiday's.
let editing = "work";
const morning = () => editing === "off" ? routine.off : routine;

// A change on the card is saved at once; the card is drawn again if it must show something new.
function saveRoutine(render = false) {
  // The other Shepherds save their own fields, which this card's copy may not have seen.
  const saved = routineOf(store.get("routine"));
  for (const k of OTHER_SHEPHERDS) routine[k] = saved[k];
  saveFields(routine);
  if (render) drawRoutine();
  else showTotal();
}

const showTotal = () => { $("routine-total").textContent = `Getting ready: ${readyMinutes(morning())} minutes after waking`; };

// A choice of sound, with a button to hear it.
function soundSelect(label, value, text, set, style) {
  const select = element("select", { ariaLabel: label }, ...SOUNDS.map(([v, name]) => new Option(name, v, false, v === value)));
  select.onchange = () => set(select.value);
  const hear = button("Hear", () => playAlarm(select.value, typeof text === "function" ? text() : text, routine.voice, style, 0.17), { ariaLabel: `Hear ${label}` });
  return element("span", { className: "sound" }, select, hear);
}

// How loud the chime, bell and alarm tones are. Hear plays a chime at the volume on the slider.
function volumeSlider() {
  const slider = element("input", { type: "range", min: 10, max: 100, step: 5, value: routine.volume, ariaLabel: "Volume of chime, bell and alarm tones" });
  const shown = element("span", { textContent: `${routine.volume}%` });
  slider.oninput = () => { routine.volume = Number(slider.value); shown.textContent = `${slider.value}%`; };
  slider.onchange = () => saveRoutine();
  const hear = button("Hear", () => playAlarm("chime", "", undefined, undefined, 0, Number(slider.value)), { ariaLabel: "Hear the tone volume" });
  return element("span", { className: "sound" }, slider, shown, hear);
}

// Which voice speaks the alarms: the best the browser has, or one of its voices by name.
function voiceSelect() {
  const select = element("select", { ariaLabel: "Voice for spoken alarms" });
  const fill = () => {
    const voices = window.speechVoices?.() || [];
    const best = pickVoice(voices, "", navigator.language);
    const mine = navigator.language.slice(0, 2).toLowerCase();
    // Voices in the user's language first.
    const sorted = [...voices].sort((a, b) => (b.lang.slice(0, 2).toLowerCase() === mine) - (a.lang.slice(0, 2).toLowerCase() === mine) || a.name.localeCompare(b.name));
    select.replaceChildren(new Option(best ? `Automatic (${best.name})` : "Automatic", ""),
      ...sorted.map(v => new Option(`${v.name} (${v.lang})`, v.name)));
    // A saved voice this browser does not have stays chosen, as it may be there elsewhere.
    if (routine.voice && !voices.some(v => v.name === routine.voice)) select.append(new Option(`${routine.voice} (not on this browser)`, routine.voice));
    select.value = routine.voice || "";
  };
  fill();
  if (window.speechSynthesis) speechSynthesis.onvoiceschanged = fill; // the list can arrive late
  select.onchange = () => { routine.voice = select.value; saveRoutine(); };
  const hear = button("Hear", () => playAlarm("voice", "Good morning. Time to get up and get ready.", select.value), { ariaLabel: "Hear this voice" });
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
  // Asked first, since it is saved at once.
  const remove = button("✕", () => { if (confirm(`Remove the step ${stage.name}?`)) { m.stages.splice(i, 1); saveRoutine(true); } }, { title: `Remove step ${i + 1}`, ariaLabel: `Remove step ${i + 1}, ${stage.name}` });
  const sound = soundSelect(`sound for step ${i + 1}`, stage.sound, () => stageText(m.stages[i]), v => { m.stages[i].sound = v; saveRoutine(); });
  return element("li", { className: "stage" },
    element("div", { className: "stage-head" }, element("strong", { textContent: `Step ${i + 1}` }), name, remove),
    element("div", { className: "stage-row" }, element("label", {}, "Takes ", minutes, " min"), sound),
    repeatBox(`step ${i + 1}`, stage.repeat, v => { m.stages[i].repeat = v; saveRoutine(); }),
    say);
}

// What the wake-up alarm says, spoken gently; empty for the kind default.
function wakeSay(m) {
  const say = element("input", { value: m.wakeSay || "", placeholder: wakeText(m.wake), ariaLabel: "What the wake-up alarm says" });
  say.onchange = () => { m.wakeSay = say.value.trim() || undefined; saveRoutine(); };
  return say;
}

// A song to wake to, if a YouTube link is given: it plays once, and then the wake-up sounds.
let stopSample = null;
function wakeMusic(m) {
  stopSample?.();
  const input = element("input", { type: "url", value: m.wakeMusic || "", placeholder: "YouTube link (optional)", ariaLabel: "Music before the wake-up: a YouTube link" });
  const note = element("p", { className: "muted" });
  const player = element("div", { className: "music-sample" });
  const hear = button("Hear", () => {
    if (stopSample) return stopSample();
    const done = () => { stopSample = null; player.replaceChildren(); hear.textContent = "Hear"; };
    const stop = playPrelude(`/player?v=${youtubeVideo(input.value)}`, done, player);
    stopSample = () => { stop(); done(); };
    hear.textContent = "Stop";
  }, { ariaLabel: "Hear the wake-up music" });
  const show = () => {
    const text = input.value.trim();
    hear.disabled = !youtubeVideo(text);
    note.textContent = !text ? "Music first: it plays once, then the wake-up sounds. With the browser extension, this needs version 2.1 of it."
      : youtubeVideo(text) ? "It plays once, then the wake-up sounds. Press Hear to check that it can be played." : "That isn't a link to a YouTube video, so there will be no music.";
  };
  const keep = () => { m.wakeMusic = input.value.trim() || undefined; saveRoutine(); };
  // A link is saved as soon as it is whole, such as when pasted; anything else when the box is left.
  input.oninput = () => { stopSample?.(); show(); if (!input.value.trim() || youtubeVideo(input.value)) keep(); };
  input.onchange = () => { if ((input.value.trim() || undefined) !== m.wakeMusic) keep(); };
  show();
  return element("div", {}, element("div", { className: "routine-row" }, element("span", { textContent: "Music first" }), input, hear), note, player);
}

// Draws the card with the saved routine.
function drawRoutine() {
  routine = routineOf(store.get("routine"));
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
  $("routine").replaceChildren(
    element("h2", { textContent: "Wake routine" }),
    element("p", { className: "muted", textContent: "Each change is saved as you make it, and the field flashes green. Wake and bed times are drawn as lines on the calendars (bed time is set under the Sleep Shepherd, warnings before goals under the Goal Shepherd, and before events under the Task Shepherd). Alarms never sound during a meeting." }),
    switchBox("Sound alarms", routine.enabled, v => { routine.enabled = v; saveRoutine(); }, { small: false }),
    switchBox("Allow only this site until I am ready for work", routine.lockUntilReady,
      v => { routine.lockUntilReady = v; saveRoutine(); }, { small: false }),
    element("p", { className: "muted", textContent: "On working days, from waking until the steps are over. Needs the browser extension." }),
    holidays, band,
    row("Voice", voiceSelect()),
    row("Tone volume", volumeSlider()),
    wakeMusic(m),
    row("Wake up", timeInput("Wake up time", m.wake, v => { m.wake = v; saveRoutine(); }),
      soundSelect("wake-up sound", m.wakeSound, () => wakeText(m.wake, m.wakeSay), v => { m.wakeSound = v; saveRoutine(); }, "gentle")),
    repeatBox("wake up", m.wakeRepeat, v => { m.wakeRepeat = v; saveRoutine(); }),
    wakeSay(m),
    element("h3", { id: "routine-total" }),
    element("ul", { className: "items stages" }, ...m.stages.map(stageCard)),
    button("Add a step", () => { m.stages.push({ name: "New step", minutes: 10, sound: "voice" }); saveRoutine(true); }));
  showTotal();
}

addEventListener("store", event => {
  if (event.detail !== "routine") return;
  drawRoutine();
});
drawRoutine();

// The switch at the top of each Shepherd's tab: off, that Shepherd raises no alarms. Its settings are kept.
function drawShepherdSwitches() {
  for (const box of document.querySelectorAll(".shepherd-on")) {
    const { key, name } = box.dataset, on = routineOf(store.get("routine"))[key] !== false;
    box.replaceChildren(switchBox(name, on, value => {
      saveFields({ ...routineOf(store.get("routine")), [key]: value });
      window.hushMusic?.(); // the page's own changes raise no "store" event
      drawShepherdSwitches();
    }, { small: false }), ...(on ? [] : [element("p", { className: "muted", textContent: `Off: the ${name} raises no alarms. Its settings are kept.` })]));
  }
}
addEventListener("store", event => { if (event.detail === "routine") drawShepherdSwitches(); });
drawShepherdSwitches();
