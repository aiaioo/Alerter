// The Goal Shepherd's card: how long before a goal's hours to warn, and how. The warning
// sounds ahead of the leave-now alarm too, when the goal needs travel. It also checks in on the goals
// once a day (what routine-core.js says in goalCheckin): a day to finish by that is near, nothing
// listed that would meet a goal, no hours given to it, no progress for some days; and it asks whether you
// have started a goal a few minutes into its hours. Uses agentCard (agentcard.js) and routine.js.

agentCard({
  id: "goalcard",
  keys: ["warnMinutes", "warnAgain", "warnSound", "warnRepeat", "goalCheckAt", "goalCheckSound", "goalDueDays", "goalStallDays", "goalStallDaysTimed", "goalStartMinutes"],
  summary: draft => {
    const warnings = [draft.warnMinutes, draft.warnAgain].map(Number).filter((m, i, all) => m > 0 && all.indexOf(m) === i);
    const before = warnings.length
      ? `Warns ${warnings.join(" and ")} minutes before a goal's hours start (before you must leave, if it needs travel).`
      : "No warning before a goal's hours.";
    const reasons = [Number(draft.goalDueDays) > 0 && `due within ${draft.goalDueDays} days`, "with nothing listed that would meet them", "with no hours given to them",
      Number(draft.goalStallDays) > 0 && `with no progress for ${draft.goalStallDays} days (${Number(draft.goalStallDaysTimed) > 0 ? draft.goalStallDaysTimed : "never"} if it has a day to finish by)`].filter(Boolean);
    const checks = [Number(draft.goalStartMinutes) > 0 && `Asks ${draft.goalStartMinutes} minutes into a goal's hours whether you have started it, if you are following its work.`,
      draft.goalCheckAt && `At ${draft.goalCheckAt} each day, speaks of goals ${reasons.join(", ").replace(/, ([^,]*)$/, ", or $1")}.`];
    return [before, ...checks.filter(Boolean)].join(" ");
  },
  build: (draft, mark, redraw) => {
    const minutes = (field, label, max = 180) => {
      const input = element("input", { type: "number", min: 0, max, value: draft[field], ariaLabel: label });
      input.onchange = () => { draft[field] = Math.max(0, Number(input.value) || 0); redraw(); };
      return input;
    };
    // The time of day of the daily check-in; empty is none.
    const check = element("input", { type: "time", value: draft.goalCheckAt || "", ariaLabel: "Time of day to check in on goals" });
    check.onchange = () => { draft.goalCheckAt = check.value; redraw(); };
    return [
      element("div", { className: "routine-row" }, element("span", { textContent: "Warn before a goal" }),
        element("span", {}, minutes("warnMinutes", "Minutes of warning before a goal"), " min"),
        soundSelect("warning sound", draft.warnSound, "Your goal starts in 30 minutes", v => { draft.warnSound = v; mark(); })),
      element("div", { className: "routine-row" }, element("span", { textContent: "And again" }),
        element("span", {}, minutes("warnAgain", "Minutes before a goal for the second warning"), " min")),
      element("p", { className: "muted", textContent: "Set a time to 0 for no warning at that time." }),
      repeatBox("goal warnings", draft.warnRepeat, v => { draft.warnRepeat = v; mark(); }),
      element("h3", { className: "check-ins", textContent: "Check-ins" }),
      element("p", { className: "muted", textContent: "Put tasks and events under a goal (on its page, or in an event's details), and log time you spent on it there, so that the Shepherd can see progress." }),
      element("div", { className: "routine-row" }, element("span", { textContent: "Check in on goals at" }),
        element("span", {}, check, " ", button("No check-ins", () => { draft.goalCheckAt = ""; redraw(); }, { ariaLabel: "Turn off the daily check-in on goals" })),
        soundSelect("check-in sound", draft.goalCheckSound, "You haven't set aside any time for your goal. Please allocate time for it.", v => { draft.goalCheckSound = v; mark(); })),
      element("div", { className: "routine-row" }, element("span", { textContent: "Say when a goal is due within" }),
        element("span", {}, minutes("goalDueDays", "Days before a goal's finish day to speak of it", 365), " days")),
      element("div", { className: "routine-row" }, element("span", { textContent: "Ask for time after no progress for" }),
        element("span", {}, minutes("goalStallDays", "Days without progress before asking for time for a goal", 365), " days")),
      element("div", { className: "routine-row" }, element("span", { textContent: "For a goal with a day to finish by" }),
        element("span", {}, minutes("goalStallDaysTimed", "Days without progress before asking for time for a goal with a day to finish by", 365), " days")),
      element("div", { className: "routine-row" }, element("span", { textContent: "Ask if you have started, after" }),
        element("span", {}, minutes("goalStartMinutes", "Minutes into a goal's hours before asking whether you have started it", 180), " min")),
      element("p", { className: "muted", textContent: "Set a number to 0 to turn that one off." }),
    ];
  },
});
