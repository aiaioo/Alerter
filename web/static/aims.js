// The first section of the Shepherds page: the Goal and Task Shepherds' suggestions for today (suggestions.js). Also the tabs of the Shepherds' settings and the shields, further down.
(() => {
  const box = $("aims");
  const goalsNow = () => store.get("goals") || [];
  let drawn = "", moved = ""; // "moved" says which end date was last changed here

  function draw() {
    const { status, suggestions } = shepherdSuggestions.all();
    const now = JSON.stringify([moved, status, suggestions.map(s => [s.key, s.title, s.when, s.to]), goalsNow().map(g => [g.id, g.name, g.due, g.met]), store.get(PRIORITY_KEY),
      (store.get("tasks") || []).filter(t => t.suggestion).map(t => [t.suggestion, t.done])]);
    if (now === drawn) return; // left as it is, so that focus is kept
    drawn = now;
    box.replaceChildren(
      element("h2", { textContent: "Suggested for today" }),
      goalsNow().some(g => !g.met)
        ? element("p", { className: "muted", textContent: [status.goals, status.priority, status.dates, status.day, status.habits, status.tasks].filter(Boolean).join(" · ") })
        : element("p", {}, element("a", { href: "/goals/", textContent: "Make your first goal" }), " to get suggestions."),
      ...(moved ? [element("p", { role: "status", textContent: moved })] : []),
      suggestions.length ? element("ul", { className: "items" }, ...suggestions.map(s => shepherdSuggestions.row(s, text => { moved = text; })))
        : element("p", { className: "muted", textContent: "Nothing to suggest today." }));
  }

  addEventListener("store", draw);
  setInterval(draw, 60000);
  draw();

  // The tabs, one for each Shepherd and one for the shields; the arrow keys move along them.
  const tabs = [...$("shepherd-tabs").children];
  const show = chosenTab => {
    for (const tab of tabs) {
      const on = tab === chosenTab;
      tab.setAttribute("aria-selected", on);
      tab.tabIndex = on ? 0 : -1;
      $(tab.getAttribute("aria-controls")).hidden = !on;
    }
  };
  for (const tab of tabs) tab.onclick = () => show(tab);
  $("shepherd-tabs").onkeydown = event => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key], at = tabs.indexOf(event.target);
    if (!step || at < 0) return;
    const next = tabs[(at + step + tabs.length) % tabs.length];
    show(next);
    next.focus();
  };
  show(tabs[0]);
  // A link to "#shields" opens the Shields tab.
  const openHash = () => {
    if (location.hash !== "#shields") return;
    history.replaceState(null, "", location.pathname + location.search);
    show($("tab-shields"));
    $("shepherd-alerts").scrollIntoView();
  };
  openHash();
  addEventListener("hashchange", openHash);
})();
