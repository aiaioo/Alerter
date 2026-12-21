// A Progress section (the Shepherds page and the Plan page): log minutes worked on a goal, as on the goal's own
// page (goals.js, progressPanel). The goal shown is the one whose hours are on now (or the next to start today),
// and another can be chosen. The time is kept in the goal's `worked` list, with the day and the time it was logged.
// mountProgress(root, goalsToday) fills the element; goalsToday(now) gives the goals with today's hours (default: as saved).
// With `fixed` (a function giving a goal's id) that goal is the one shown, without a choice. Gives back a function to redraw.
function mountProgress(root, goalsToday = () => store.get("goals") || [], fixed = null) {
  const hhmm = m => `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
  let chosen = ""; // a goal picked by hand; kept until it is no longer there
  let minutes = 30;
  let busy = false;

  const make = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };

  // The goal at hand: the one with hours now, else the next with hours later today, else the first that is open.
  function suggested(now, open) {
    const day = now.getDay(), at = now.getHours() * 60 + now.getMinutes();
    const slots = goalsToday(now).filter(g => !g.met && !g.inactive).flatMap(g => g.slots.filter(s => s.day === day && s.end > s.start).map(s => ({ id: g.id, ...s })));
    const under = slots.find(s => s.start <= at && at < s.end) || slots.filter(s => s.start > at).sort((a, b) => a.start - b.start)[0];
    return under?.id || open[0]?.id;
  }

  function draw() {
    if (busy || root.contains(document.activeElement)) return; // not while typing or choosing
    const now = new Date(), today = keyOf(now);
    const open = inGoalOrder((store.get("goals") || []).filter(g => !g.met && !g.inactive));
    if (!open.length) { root.replaceChildren(); return; }
    if (!open.some(g => g.id === chosen)) chosen = "";
    const id = (fixed && fixed()) || chosen || suggested(now, open);
    const goal = open.find(g => g.id === id) || open[0];
    const select = make("select", { ariaLabel: "Goal to log time for" }, ...open.map(g => make("option", { value: g.id, textContent: g.name, selected: g.id === goal.id })));
    const input = make("input", { type: "number", min: 5, max: 1440, step: 5, value: minutes, required: true, ariaLabel: "Add minutes worked now" });
    input.oninput = () => { minutes = input.value; };
    const form = make("form", { className: "slot-form" },
      ...(fixed ? [] : [make("label", {}, "Goal ", select)]), make("label", {}, "Add minutes worked now ", input), make("button", { className: "primary", textContent: "Log time" }));
    select.onchange = () => { chosen = select.value; select.blur(); draw(); };
    form.onsubmit = async event => {
      event.preventDefault();
      const n = Math.round(Number(input.value));
      if (!(n > 0)) return;
      busy = true;
      const when = new Date();
      const entry = { day: keyOf(when), minutes: n, at: hhmm(when.getHours() * 60 + when.getMinutes()) };
      const saved = (store.get("goals") || []).map(g => g.id === goal.id ? { ...g, worked: [...(g.worked || []), entry].sort((a, b) => a.day.localeCompare(b.day)).slice(-500) } : g);
      try { await store.set("goals", saved); window.postMessage({ from: "minclutter-page", type: "goals" }, location.origin); } finally { busy = false; }
      root.contains(document.activeElement) && document.activeElement.blur();
      draw();
    };
    const mine = (goal.worked || []).filter(w => w.day === today);
    const total = mine.reduce((sum, w) => sum + w.minutes, 0);
    root.replaceChildren(make("h3", { className: "today-title", textContent: "Progress" }), form,
      make("p", { className: "muted", textContent: total ? `Logged today for ${goal.name}: ${total} min (${mine.map(w => `${w.at ? `${w.at}: ` : ""}${w.minutes}`).join(", ")}).` : `Nothing logged today for ${goal.name}.` }));
  }

  addEventListener("store", event => { if (event.detail === "goals") draw(); });
  setInterval(draw, 5000);
  draw();
  return draw;
}
