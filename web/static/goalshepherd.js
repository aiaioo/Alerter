// The Goal Shepherd's card: how long before a goal's hours to warn, and how. The warning
// sounds ahead of the leave-now alarm too, when the goal needs travel. It also checks in on the goals
// once a day (what routine-core.js says in goalCheckin): a day to finish by that is near, nothing
// listed that would meet a goal, no hours given to it, no progress for some days; and it asks whether you
// have started a goal a few minutes into its hours. Uses agentCard (agentcard.js) and routine.js.

agentCard({
  id: "goalcard",
  keys: ["warnMinutes", "warnAgain", "warnSound", "warnRepeat", "goalCheckOn", "goalCheckAt", "goalCheckSound", "goalDueDays", "goalStallDays", "goalStallDaysTimed", "goalStartMinutes",
    "goalLeaveOn", "goalStartOn", "nightWarnMinutes", "endOfDayOn", "morningPopupAfter", "eveningPopupAt", "eveningNoticeAt", "eveningFrom", "wakeEventsOn"],
  summary: draft => {
    const warnings = [draft.warnMinutes, draft.warnAgain].map(Number).filter((m, i, all) => m > 0 && all.indexOf(m) === i);
    const before = warnings.length
      ? `Warns ${warnings.join(" and ")} minutes before a goal's hours start (before you must leave, if it needs travel).`
      : "No warning before a goal's hours.";
    const reasons = [Number(draft.goalDueDays) > 0 && `due within ${draft.goalDueDays} days`, "with nothing listed that would meet them", "with no hours given to them",
      Number(draft.goalStallDays) > 0 && `with no progress for ${draft.goalStallDays} days (${Number(draft.goalStallDaysTimed) > 0 ? draft.goalStallDaysTimed : "never"} if it has a day to finish by)`].filter(Boolean);
    const checks = [Number(draft.goalStartMinutes) > 0 && `Asks ${draft.goalStartMinutes} minutes into a goal's hours whether you have started it, if you are following its work.`,
      draft.goalCheckOn && draft.goalCheckAt && `At ${draft.goalCheckAt} each day, speaks of goals ${reasons.join(", ").replace(/, ([^,]*)$/, ", or $1")}.`];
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
    const onOff = (field, label) => switchBox(label, draft[field], on => { draft[field] = on; redraw(); });
    const clockAt = (field, label) => {
      const input = element("input", { type: "time", value: draft[field] || "", ariaLabel: label });
      input.onchange = () => { draft[field] = input.value; redraw(); };
      return input;
    };
    return [
      element("div", { className: "routine-row" }, element("span", { textContent: "Warn before a goal" }),
        element("span", {}, minutes("warnMinutes", "Minutes of warning before a goal"), " min"),
        soundSelect("warning sound", draft.warnSound, "Your goal starts in 30 minutes", v => { draft.warnSound = v; mark(); })),
      element("div", { className: "routine-row" }, element("span", { textContent: "And again" }),
        element("span", {}, minutes("warnAgain", "Minutes before a goal for the second warning"), " min")),
      element("p", { className: "muted", textContent: "Set a time to 0 for no warning at that time." }),
      repeatBox("goal warnings", draft.warnRepeat, v => { draft.warnRepeat = v; mark(); }),
      onOff("goalStartOn", "Say \"Time to start\" when a goal's hours begin"),
      onOff("goalLeaveOn", "Say \"Leave now\" when it is time to travel to a goal"),
      element("h3", { className: "check-ins", textContent: "Check-ins" }),
      element("p", { className: "muted", textContent: "Put tasks and events under a goal (on its page, or in an event's details), and log time you spent on it there, so that the Shepherd can see progress." }),
      onOff("goalCheckOn", "Also say the check-in aloud each day (it is always shown under Suggested for today)"),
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
      element("h3", { className: "check-ins", textContent: "Night, evening and morning" }),
      element("div", { className: "routine-row" }, element("span", { textContent: "Warn of goals and events in the night" }),
        element("span", {}, minutes("nightWarnMinutes", "Minutes before bed to warn of a goal or event in the night", 360), " min before bed")),
      element("p", { className: "muted", textContent: "Also warns of events soon after you wake. 0 for no warning." }),
      onOff("endOfDayOn", "Pop up the top suggestions, morning and evening (on the website)"),
      element("div", { className: "routine-row" }, element("span", { textContent: "In the morning" }),
        element("span", {}, minutes("morningPopupAfter", "Minutes after waking to pop up suggestions", 720), " min after waking")),
      element("div", { className: "routine-row" }, element("span", { textContent: "In the evening, at" }),
        element("span", {}, clockAt("eveningPopupAt", "Time of day to pop up suggestions in the evening"))),
      element("div", { className: "routine-row" }, element("span", { textContent: "Tell of the evening's events at" }),
        element("span", {}, clockAt("eveningNoticeAt", "Time of day to tell of the evening's events"), " ",
          button("Don't tell", () => { draft.eveningNoticeAt = ""; redraw(); }, { ariaLabel: "Turn off the word about the evening's events" }))),
      element("div", { className: "routine-row" }, element("span", { textContent: "Events count as the evening's from" }),
        element("span", {}, clockAt("eveningFrom", "Time from which events are the evening's"))),
      onOff("wakeEventsOn", "Tell of the day's events once you answer the wake-up alarm"),
    ];
  },
});
