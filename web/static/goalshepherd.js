// The Goal Shepherd's card: how long before a goal's hours to warn, and how. The warning
// sounds ahead of the leave-now alarm too, when the goal needs travel. Uses agentCard
// (agentcard.js) and routine.js.

agentCard({
  id: "goalcard",
  keys: ["warnMinutes", "warnAgain", "warnSound", "warnRepeat"],
  saveLabel: "Save warning",
  summary: draft => {
    const warnings = [draft.warnMinutes, draft.warnAgain].map(Number).filter((m, i, all) => m > 0 && all.indexOf(m) === i);
    return warnings.length
      ? `Warns ${warnings.join(" and ")} minutes before a goal's hours start (before you must leave, if it needs travel).`
      : "No warning before a goal's hours.";
  },
  build: (draft, mark, redraw) => {
    const minutes = (field, label) => {
      const input = element("input", { type: "number", min: 0, max: 180, value: draft[field], ariaLabel: label });
      input.onchange = () => { draft[field] = Math.max(0, Number(input.value) || 0); redraw(); };
      return input;
    };
    return [
      element("div", { className: "routine-row" }, element("span", { textContent: "Warn before a goal" }),
        element("span", {}, minutes("warnMinutes", "Minutes of warning before a goal"), " min"),
        soundSelect("warning sound", draft.warnSound, "Your goal starts in 10 minutes", v => { draft.warnSound = v; mark(); })),
      element("div", { className: "routine-row" }, element("span", { textContent: "And again" }),
        element("span", {}, minutes("warnAgain", "Minutes before a goal for the second warning"), " min")),
      element("p", { className: "muted", textContent: "Set a time to 0 for no warning at that time." }),
      repeatBox("goal warnings", draft.warnRepeat, v => { draft.warnRepeat = v; mark(); }),
    ];
  },
});
