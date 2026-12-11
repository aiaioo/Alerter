// The Account page's pairs of weekly goal calendars: for each week, the one intended on the Goals
// page and the one that was actually done, painted on the Plan page (actual-core.js), side by side,
// with the hours each goal had and the week's wake and bed times, planned and actual. Uses
// plan-core.js, routine-core.js and actual-core.js.

const PAIR_LETTERS = "SMTWTFS"; // by day, 0 being Sunday
const PAIR_ORDER = [1, 2, 3, 4, 5, 6, 0]; // a week runs Monday to Sunday

function pairNode(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

// A week as a small calendar: a column a day, the hours drawn down it. "slots" is
// [[goalId, day, start, end]] and "names" { id: { name, colour } }.
function miniWeek(slots, names, label) {
  const days = PAIR_ORDER.map(day => {
    const letter = PAIR_LETTERS[day];
    const column = pairNode("div", { className: "mini-day" });
    for (const [id, d, start, end] of slots.filter(s => s[1] === day)) {
      const who = names[id] || { name: "Goal", colour: "#888" };
      const block = pairNode("div", { className: "mini-block", title: `${who.name}, ${timeOf(start)} to ${timeOf(end % 1440)}` });
      block.style.cssText = `top:${start / 14.4}%;height:${(end - start) / 14.4}%;background:${who.colour}`;
      column.append(block);
    }
    return pairNode("div", {}, pairNode("small", { textContent: letter }), column);
  });
  return pairNode("figure", { className: "mini-week" }, pairNode("figcaption", { textContent: label }),
    pairNode("div", { className: "mini-days", role: "img", ariaLabel: `${label}: ${slots.length ? `${slots.length} stretches of goal hours` : "no goal hours"}` }, ...days));
}

// The pairs, newest week first, as nodes. "say" turns a day into words.
function weekPairs({ filled, history, actuals, goalEdits, goals, routine, shifts, today, say }) {
  const here = mondayOf(today);
  const weeks = [...new Set([here, ...(history?.weeks || []).map(w => w.week), ...Object.keys(actuals || {})])].sort().reverse();
  return weeks.map(week => {
    const intended = week >= here ? intendedNow(history, goals, week, today) : intendedFor(history, goals, week);
    const planned = intended.flatMap(g => g.slots.map(([day, start, end]) => [g.id, day, start, end]));
    const actual = actualOf(actuals, week, intended);
    const names = { ...Object.fromEntries(intended.map(g => [g.id, { name: g.name, colour: g.colour }])), ...actual.goals };
    const hoursPlanned = hoursByGoal(planned), hoursDone = hoursByGoal(actual.slots);
    const total = id => `${names[id]?.name || "Goal"}: intended ${+(hoursPlanned[id] || 0).toFixed(2)} h, actual ${+(hoursDone[id] || 0).toFixed(2)} h`;
    const ids = [...new Set([...Object.keys(hoursPlanned), ...Object.keys(hoursDone)])];
    const life = actual.painted && actuals[week].life?.length ? actuals[week].life : lifeOf(routine, shifts, week);
    const pct = x => `${Math.round(x * 100)}%`;
    const [coverPlanned, coverDone] = [wakingCover(planned, life), wakingCover(actual.slots, life)];
    const fill = filled?.[week];
    const edited = sameDayEdits(actuals?.[week], (goalEdits?.edits || []).filter(e => e.week === week));
    // Only the two shares and the diagrams show; the rest is behind "Details".
    const shares = [coverPlanned !== null && planned.length && `% goal hours / waking hours: ${pct(coverPlanned)} intended${actual.painted ? `, ${pct(coverDone)} actual` : ""}`,
      fill?.of > 0 && `% active hours / goal hours: ${pct(fill.minutes / fill.of)}`].filter(Boolean);
    const item = pairNode("li", { className: "item week-pair" },
      pairNode("strong", { textContent: `${week === here ? "This week, from" : "Week of"} ${say(week)}` }),
      pairNode("div", { className: "mini-pair" }, miniWeek(planned, names, "Intended"),
        miniWeek(actual.slots, names, actual.painted ? "Actual" : "Actual (as intended: nothing painted)")),
      ...shares.map(text => pairNode("p", { className: "muted", textContent: text })),
      pairNode("details", {}, pairNode("summary", { textContent: "Details" }),
        ids.length ? pairNode("ul", { className: "muted pair-hours" }, ...ids.map(id => pairNode("li", { textContent: total(id) }))) : pairNode("p", { className: "muted", textContent: "No goal hours." }),
        ...(fill?.of > 0 ? [pairNode("p", { className: "muted", textContent: `Active hours: ${fill.minutes} of the ${fill.of} minutes given to goals were filled with tasks done and content linked to the goal.` })] : []),
        ...(Object.keys(edited).length ? [pairNode("p", { className: "muted", textContent: `Hours changed on the day itself: ${Object.entries(edited).map(([date, n]) => `${DAYS_SHORT[weekdayOf(date)]} ${say(date)} (${n} ${n === 1 ? "time" : "times"})`).join(", ")}. Many changes on a day suggest the goals were hard to keep to.` })] : []),
        pairNode("h5", { textContent: "Wake and bed times" }),
        ...life.filter(d => d.date <= today || d.wake.heard || d.wake.by || d.sleep.heard || d.sleep.by).map(d =>
          pairNode("p", { textContent: `${DAYS_SHORT[d.day]} ${say(d.date)}: ${lifeText(d)}` }))));
    return item;
  });
}
const DAYS_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
