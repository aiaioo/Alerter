// The Sleep Shepherd's card, its sleep routine: getting ready for bed (the first step repeats
// until you say you heard it, and then says the rest need no answer), getting into bed, and what
// follows, such as soft music. It shows the hours of sleep until you wake up, and the eighths
// of the day (three hours each) that you sleep through. The bed time is drawn as a line on the
// calendars. Uses agentCard (agentcard.js), routine.js and routine-core.js.

const sleepPad = n => String(n).padStart(2, "0");
const sleepClock = m => `${sleepPad(Math.floor(m / 60) % 24)}:${sleepPad(m % 60)}`;
const SLEEP_KEYS = ["bed", "bedSound", "bedName", "bedSay", "bedMinutes", "sleepBefore", "sleepAfter", "nightWarnMinutes"];

// The routine as the card has it: the saved one with the card's own changes.
const withDraft = draft => ({ ...routineOf(store.get("routine")), ...draft });

// "Bed at 22:30. Sleep until 05:30 tomorrow: 7 h."
function sleepSummary(draft, now = new Date()) {
  const routine = withDraft(draft), weekday = now.getDay();
  const slept = sleepMinutes(routine, weekday);
  const bed = timeMinutes(routine.bed);
  const wakeOn = bed < 12 * 60 ? weekday : (weekday + 1) % 7;
  const wake = profileOn(routine, wakeOn);
  let text = `Bed at ${routine.bed}. You wake at ${wake.wake} ${bed < 12 * 60 ? "that morning" : "tomorrow"} (a ${wake.kind === "off" ? "holiday" : "working day"}): ${hoursText(slept)} of sleep.`;
  // Within a few hours of bed time, or still up in the small hours: what going to bed now would give.
  const minutes = now.getHours() * 60 + now.getMinutes();
  if (minutes >= bed - 180 || minutes < timeMinutes(profileOn(routine, weekday).wake)) {
    text += ` If you went to bed now: ${hoursText(sleepMinutes(routine, weekday, minutes))}.`;
  }
  return text;
}

// The eight three-hour blocks of the day, with the stretches slept shaded in.
function eighthsStrip(draft) {
  const routine = withDraft(draft);
  const cells = sleepEighths(routine, new Date().getDay()).map(({ start, spans }) => {
    const cell = element("div", { className: `eighth-cell${spans.length ? " asleep" : ""}`, title: spans.length
      ? `Asleep ${spans.map(([from, to]) => `${sleepClock(from)} to ${sleepClock(to)}`).join(" and ")}` : "Awake" },
      element("span", { textContent: `${sleepPad(start / 60)}–${sleepPad(start / 60 + 3)}` }));
    for (const [from, to] of spans) {
      const fill = element("i", { className: "sleep-fill" });
      fill.style.left = `${(from - start) / 180 * 100}%`;
      fill.style.width = `${(to - from) / 180 * 100}%`;
      cell.append(fill);
    }
    return cell;
  });
  return element("div", { className: "eighth-sleep", role: "img", ariaLabel: "The eighths of the day you sleep through, shaded" }, ...cells);
}

// One step of the sleep routine. Only the first step of getting ready asks for an answer; every
// other step is quiet, so it has no repeat option.
function sleepStage(list, i, { first, mark, redraw }) {
  const stage = list[i];
  const name = element("input", { value: stage.name, required: true, ariaLabel: `Step ${i + 1} name` });
  name.onchange = () => { stage.name = name.value.trim() || stage.name; mark(); };
  const minutes = element("input", { type: "number", min: 1, max: 240, value: stage.minutes, ariaLabel: `${stage.name} minutes` });
  minutes.onchange = () => { stage.minutes = Math.max(1, Number(minutes.value) || 1); redraw(); };
  const say = element("input", { value: stage.say || "", placeholder: "What to say (optional)", ariaLabel: `What ${stage.name} says` });
  say.onchange = () => { stage.say = say.value.trim() || undefined; mark(); };
  // Asked first, since it is saved at once.
  const remove = button("✕", () => { if (confirm(`Remove the step ${stage.name}?`)) { list.splice(i, 1); redraw(); } }, { title: `Remove ${stage.name}`, ariaLabel: `Remove step ${i + 1}, ${stage.name}` });
  const parts = [
    element("div", { className: "stage-head" }, element("strong", { textContent: `Step ${i + 1}` }), name, remove),
    element("div", { className: "stage-row" }, element("label", {}, "Takes ", minutes, " min"),
      soundSelect(`sound for ${stage.name}`, stage.sound, () => stage.say || stage.name, v => { stage.sound = v; redraw(); })),
    say,
  ];
  if (first) {
    const after = element("input", { value: stage.afterHeard || "", placeholder: "What to say once heard (optional)", ariaLabel: "What to say once you have said you heard it" });
    after.onchange = () => { stage.afterHeard = after.value.trim() || undefined; mark(); };
    parts.splice(2, 0, repeatBox(stage.name, stage.repeat, v => { stage.repeat = v; mark(); }));
    parts.push(after);
  }
  return element("li", { className: "stage" }, ...parts);
}

const sleep = agentCard({
  id: "sleep",
  keys: SLEEP_KEYS,
  summary: draft => sleepSummary(draft),
  build: (draft, mark, redraw) => {
    const times = sleepTimes(withDraft(draft));
    const row = (label, ...parts) => element("div", { className: "routine-row" }, element("span", { textContent: label }), ...parts);
    // Getting into bed is a step like the others: a name, a time, how long it takes, a sound
    // and what is said. It is quiet, so it has no repeat option.
    const bedName = element("input", { value: draft.bedName || "", required: true, ariaLabel: "Name of the step of getting into bed" });
    bedName.onchange = () => { draft.bedName = bedName.value.trim() || "Get into bed"; redraw(); };
    const bedMinutes = element("input", { type: "number", min: 1, max: 60, value: draft.bedMinutes, ariaLabel: "Minutes to get into bed" });
    bedMinutes.onchange = () => { draft.bedMinutes = Math.max(1, Number(bedMinutes.value) || 1); redraw(); };
    const bedSay = element("input", { value: draft.bedSay || "", placeholder: "What to say (optional)", ariaLabel: `What ${draft.bedName} says` });
    bedSay.onchange = () => { draft.bedSay = bedSay.value.trim() || undefined; mark(); };
    const addBefore = button("Add a step", () => { draft.sleepBefore.push({ name: "New step", minutes: 5, sound: "voice" }); redraw(); });
    const addAfter = button("Add a step", () => { draft.sleepAfter.push({ name: "New step", minutes: 10, sound: "voice" }); redraw(); });
    // An hour before bed, if a goal or an event is scheduled in the night, past bed time.
    const nightWarn = element("input", { type: "number", min: 0, max: 360, value: draft.nightWarnMinutes, ariaLabel: "Minutes before bed to warn of a goal or event in the night" });
    nightWarn.onchange = () => { draft.nightWarnMinutes = Math.max(0, Number(nightWarn.value) || 0); redraw(); };
    return [
      eighthsStrip(draft),
      row("Warn about the night", element("span", {}, nightWarn, " min before bed")),
      element("p", { className: "muted", textContent: "If a goal or an event is scheduled between bed time and waking, you are told about it then, so that you can set an alarm to wake up for it. 0 for no warning." }),
      element("h3", { textContent: `1. Get ready for bed: ${times.getReady.length ? `from ${sleepClock(times.getReady[0].start)}` : "no steps"}` }),
      element("ul", { className: "items stages" }, ...draft.sleepBefore.map((_, i) => sleepStage(draft.sleepBefore, i, { first: i === 0, mark, redraw }))),
      addBefore,
      element("h3", { textContent: `2. ${draft.bedName || "Get into bed"}` }),
      element("ul", { className: "items stages" }, element("li", { className: "stage" },
        element("div", { className: "stage-head" }, element("strong", { textContent: "Step" }), bedName),
        element("div", { className: "stage-row" },
          element("label", {}, "At ", timeInput("Time to get into bed", draft.bed, v => { draft.bed = v; redraw(); })),
          soundSelect(`sound for ${draft.bedName}`, draft.bedSound, () => draft.bedSay || draft.bedName, v => { draft.bedSound = v; mark(); })),
        element("div", { className: "stage-row" }, element("label", {}, "Takes ", bedMinutes, " min")),
        bedSay)),
      element("h3", { textContent: `3. In bed: ${times.then.length ? `from ${sleepClock(times.goToBed.end)} to ${sleepClock(times.end)}` : "no steps"}` }),
      element("ul", { className: "items stages" }, ...draft.sleepAfter.map((_, i) => sleepStage(draft.sleepAfter, i, { first: false, mark, redraw }))),
      addAfter,
      element("p", { className: "muted", textContent: "Only the first step asks you to say \"I heard you\", and repeats until you do. Every other step is said once: no popup, and nothing to answer." }),
    ];
  },
});
setInterval(sleep.refresh, 30000);
