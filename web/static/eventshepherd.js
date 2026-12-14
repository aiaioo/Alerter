// The Event Shepherd's card: how long before a calendar event to warn, and how. Events
// are the timed items on the Plan page; each one that is not done gets the warnings: one
// further out, and then a closer one. Uses agentCard (agentcard.js) and routine.js.

const eventWarnings = draft => [draft.eventWarnMinutes, draft.eventWarnAgain].map(Number).filter((m, i, all) => m > 0 && all.indexOf(m) === i);

agentCard({
  id: "eventcard",
  keys: ["eventEarlyMinutes", "eventWarnMinutes", "eventWarnAgain", "eventWarnSound", "eventWarnRepeat"],
  saveLabel: "Save warnings",
  summary: draft => {
    const warnings = eventWarnings(draft);
    const early = draft.eventEarlyMinutes;
    return [warnings.length ? `Warns ${warnings.join(" and ")} minutes before each event on your calendar.` : "",
      early.length ? `When you are free that long before one, warns ${early.join(", ").replace(/, (\d+)$/, " and $1")} minutes before it.` : ""]
      .filter(Boolean).join(" ") || "No warning before events.";
  },
  build: (draft, mark, redraw) => {
    const minutes = (field, label) => {
      const input = element("input", { type: "number", min: 0, max: 180, value: draft[field], ariaLabel: label });
      input.onchange = () => { draft[field] = Math.max(0, Number(input.value) || 0); redraw(); };
      return input;
    };
    // The early warnings, furthest first; one set to 0 is dropped from the list.
    const EARLY = 4;
    const early = at => {
      const input = element("input", { type: "number", min: 0, max: 720, value: draft.eventEarlyMinutes[at] || 0, ariaLabel: `Minutes of early warning ${at + 1}` });
      input.onchange = () => {
        const times = Array.from({ length: EARLY }, (_, i) => draft.eventEarlyMinutes[i] || 0);
        times[at] = Math.max(0, Number(input.value) || 0);
        draft.eventEarlyMinutes = times.filter((m, i) => m > 0 && times.indexOf(m) === i).sort((a, b) => b - a);
        redraw();
      };
      return input;
    };
    return [
      ...Array.from({ length: EARLY }, (_, at) => element("div", { className: "routine-row" },
        element("span", { textContent: at ? "And early again" : "Early, if you are free" }), element("span", {}, early(at), " min"))),
      element("div", { className: "routine-row" }, element("span", { textContent: "Warn before an event" }),
        element("span", {}, minutes("eventWarnMinutes", "Minutes of warning before an event"), " min"),
        soundSelect("event warning sound", draft.eventWarnSound, "Your meeting starts in 30 minutes", v => { draft.eventWarnSound = v; mark(); })),
      element("div", { className: "routine-row" }, element("span", { textContent: "And again" }),
        element("span", {}, minutes("eventWarnAgain", "Minutes before an event for the second warning"), " min")),
      element("p", { className: "muted", textContent: "Set a time to 0 for no warning at that time." }),
      repeatBox("event warnings", draft.eventWarnRepeat, v => { draft.eventWarnRepeat = v; mark(); }),
    ];
  },
});
