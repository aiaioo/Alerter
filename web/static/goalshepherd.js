// The Goal Shepherd's card: how long before a goal's hours to warn, and how. The warning
// sounds ahead of the leave-now alarm too, when the goal needs travel. Uses agentCard
// (agentcard.js) and routine.js.

agentCard({
  id: "goalcard",
  keys: ["warnMinutes", "warnSound", "warnRepeat"],
  saveLabel: "Save warning",
  summary: draft => Number(draft.warnMinutes) > 0
    ? `Warns ${draft.warnMinutes} minutes before a goal's hours start (before you must leave, if it needs travel).`
    : "No warning before a goal's hours.",
  build: (draft, mark, redraw) => {
    const minutes = element("input", { type: "number", min: 0, max: 180, value: draft.warnMinutes, ariaLabel: "Minutes of warning before a goal" });
    minutes.onchange = () => { draft.warnMinutes = Math.max(0, Number(minutes.value) || 0); redraw(); };
    return [
      element("div", { className: "routine-row" }, element("span", { textContent: "Warn before a goal" }),
        element("span", {}, minutes, " min"),
        soundSelect("warning sound", draft.warnSound, "Your goal starts in 10 minutes", v => { draft.warnSound = v; mark(); })),
      repeatBox("goal warnings", draft.warnRepeat, v => { draft.warnRepeat = v; mark(); }),
    ];
  },
});
