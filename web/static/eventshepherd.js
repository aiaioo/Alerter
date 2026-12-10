// The Event Shepherd's card: how long before a calendar event to warn, and how. Events
// are the timed items on the Plan page; each one that is not done gets the warning.
// Uses agentCard (agentcard.js) and routine.js.

agentCard({
  id: "eventcard",
  keys: ["eventWarnMinutes", "eventWarnSound", "eventWarnRepeat"],
  saveLabel: "Save warning",
  summary: draft => Number(draft.eventWarnMinutes) > 0
    ? `Warns ${draft.eventWarnMinutes} minutes before each event on your calendar.`
    : "No warning before events.",
  build: (draft, mark, redraw) => {
    const minutes = element("input", { type: "number", min: 0, max: 180, value: draft.eventWarnMinutes, ariaLabel: "Minutes of warning before an event" });
    minutes.onchange = () => { draft.eventWarnMinutes = Math.max(0, Number(minutes.value) || 0); redraw(); };
    return [
      element("div", { className: "routine-row" }, element("span", { textContent: "Warn before an event" }),
        element("span", {}, minutes, " min"),
        soundSelect("event warning sound", draft.eventWarnSound, "Your meeting starts in 10 minutes", v => { draft.eventWarnSound = v; mark(); })),
      repeatBox("event warnings", draft.eventWarnRepeat, v => { draft.eventWarnRepeat = v; mark(); }),
    ];
  },
});
