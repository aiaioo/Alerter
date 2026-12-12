// The Metrics page's weekly goal calendars: for each week, the calendar as it stood at the end of the week (the one
// painted on the Plan page, actual-core.js, or else the Goals page's), with the share of waking hours it covers,
// how far ahead it was planned, the share of its time filled with tasks and content, the hours each goal had and the week's wake and bed
// times. Uses plan-core.js, routine-core.js and actual-core.js.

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

// The week's hours by goal as bars: goals along the bottom, hours up the side. "hours" is { id: hours }.
function hoursChart(hours, names) {
  const ids = Object.keys(hours).sort((a, b) => hours[b] - hours[a]);
  const top = Math.max(1, Math.ceil(Math.max(...ids.map(id => hours[id]))));
  const bars = ids.map(id => {
    const who = names[id] || { name: "Goal", colour: "#888" };
    const bar = pairNode("div", { className: "hours-bar", title: `${who.name}: ${+hours[id].toFixed(2)} h` });
    bar.style.cssText = `height:${hours[id] / top * 100}%;background:${who.colour}`;
    return pairNode("div", { className: "hours-col" }, pairNode("small", { className: "hours-val", textContent: +hours[id].toFixed(1) }),
      pairNode("div", { className: "hours-well" }, bar), pairNode("small", { className: "hours-name", textContent: who.name, title: who.name }));
  });
  const axis = pairNode("div", { className: "hours-axis" }, pairNode("small", { textContent: `${top} h` }), pairNode("small", { textContent: "0" }));
  return pairNode("figure", { className: "hours-chart", role: "img", ariaLabel: `Hours by goal: ${ids.map(id => `${names[id]?.name || "Goal"} ${+hours[id].toFixed(1)}`).join(", ")}` },
    pairNode("figcaption", { textContent: "Hours by goal" }), pairNode("div", { className: "hours-plot" }, axis, ...bars));
}

// The pairs, newest week first, as nodes. "say" turns a day into words.
function weekPairs({ filled, history, actuals, goalEdits, goals, routine, shifts, today, say }) {
  const here = mondayOf(today);
  const weeks = [...new Set([here, ...(history?.weeks || []).map(w => w.week), ...Object.keys(actuals || {})])].sort().reverse();
  return weeks.map(week => {
    const intended = week >= here ? intendedNow(history, goals, week, today) : intendedFor(history, goals, week);
    const actual = actualOf(actuals, week, intended);
    const names = { ...Object.fromEntries(intended.map(g => [g.id, { name: g.name, colour: g.colour }])), ...actual.goals };
    const hoursDone = hoursByGoal(actual.slots);
    const total = id => `${names[id]?.name || "Goal"}: ${+(hoursDone[id] || 0).toFixed(2)} h`;
    const ids = Object.keys(hoursDone);
    const life = actual.painted && actuals[week].life?.length ? actuals[week].life : lifeOf(routine, shifts, week);
    const pct = x => `${Math.round(x * 100)}%`;
    const coverDone = wakingCover(actual.slots, life);
    const fill = filled?.[week];
    const edited = sameDayEdits(actuals?.[week], (goalEdits?.edits || []).filter(e => e.week === week));
    const ahead = foresight(actual.slots, week, actuals?.[week], goalEdits?.edits);
    // Only the two shares, Foresight and the diagrams show; the rest is behind "Details".
    // Both are on the goals as they stand at the end of the week: the painted calendar, or the intended one if nothing was painted.
    const shares = [coverDone !== null && actual.slots.length && ["G/W", pct(coverDone), "% goal hours / waking hours"],
      fill?.of > 0 && ["A/G", pct(fill.minutes / fill.of), "% active hours / goal hours"],
      ahead !== null && ["Foresight", `${Math.round(ahead)} h`, "average hours planned ahead"]].filter(Boolean);
    // Each share as a hero: the figure large, with its short form and then its full form below.
    const heroes = shares.length ? pairNode("div", { className: "heroes" }, ...shares.map(([short, value, full]) =>
      pairNode("div", { className: "hero", title: `${full}: ${value}` }, pairNode("strong", { className: "hero-value", textContent: value }),
        pairNode("span", { className: "hero-short", textContent: short }), pairNode("small", { className: "hero-full muted", textContent: full })))) : null;
    const item = pairNode("li", { className: "item week-pair" },
      pairNode("strong", { textContent: `${week === here ? "This week, from" : "Week of"} ${say(week)}` }),
      ...(heroes ? [heroes] : []),
      pairNode("div", { className: "mini-pair" }, miniWeek(actual.slots, names, "Actual"), ...(ids.length ? [hoursChart(hoursDone, names)] : [])),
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
