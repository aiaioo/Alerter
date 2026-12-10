// The Event Shepherd's card: how long before a calendar event to warn, and how. Events
// are the timed items on the Plan page; each one that is not done gets the warnings: one
// further out, and then a closer one. Uses agentCard (agentcard.js) and routine.js.

const eventWarnings = draft => [draft.eventWarnMinutes, draft.eventWarnAgain].map(Number).filter((m, i, all) => m > 0 && all.indexOf(m) === i);

agentCard({
  id: "eventcard",
  keys: ["eventWarnMinutes", "eventWarnAgain", "eventWarnSound", "eventWarnRepeat"],
  saveLabel: "Save warnings",
  summary: draft => {
    const warnings = eventWarnings(draft);
    return warnings.length
      ? `Warns ${warnings.join(" and ")} minutes before each event on your calendar.`
      : "No warning before events.";
  },
  build: (draft, mark, redraw) => {
    const minutes = (field, label) => {
      const input = element("input", { type: "number", min: 0, max: 180, value: draft[field], ariaLabel: label });
      input.onchange = () => { draft[field] = Math.max(0, Number(input.value) || 0); redraw(); };
      return input;
    };
    return [
      element("div", { className: "routine-row" }, element("span", { textContent: "Warn before an event" }),
        element("span", {}, minutes("eventWarnMinutes", "Minutes of warning before an event"), " min"),
        soundSelect("event warning sound", draft.eventWarnSound, "Your meeting starts in 10 minutes", v => { draft.eventWarnSound = v; mark(); })),
      element("div", { className: "routine-row" }, element("span", { textContent: "And again" }),
        element("span", {}, minutes("eventWarnAgain", "Minutes before an event for the second warning"), " min")),
      element("p", { className: "muted", textContent: "Set a time to 0 for no warning at that time." }),
      repeatBox("event warnings", draft.eventWarnRepeat, v => { draft.eventWarnRepeat = v; mark(); }),
    ];
  },
});
