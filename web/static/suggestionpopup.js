// The top suggestions as a popup, once in the morning soon after waking and once in the evening (the times are set on the
// Goal Shepherd's tab), on whichever page of the site is open, with a link to the full list. If no page was open at the
// time, it comes when one is next opened: in the morning's case, until the evening's time. Needs suggestions.js.
(() => {
  // Not in a page framed within another (the Meetings tab), which has the popup itself.
  if (window.top !== window) return;
  const h = (tag, props = {}, ...kids) => { const node = Object.assign(document.createElement(tag), props); node.append(...kids); return node; };
  const TOP = 5;

  function show(top) {
    const dialog = h("dialog", { id: "suggestion-popup", className: "suggestion-popup" });
    const list = h("ul", { className: "items" }), said = h("p", { role: "status" });
    const close = () => { removeEventListener("store", draw); dialog.close(); dialog.remove(); };
    // Those shown that still stand, as they now are.
    function draw() {
      const left = shepherdSuggestions.all().suggestions.filter(s => top.includes(s.key));
      if (!left.length && !said.textContent) return close();
      list.replaceChildren(...left.map(s => shepherdSuggestions.row(s, text => { said.textContent = text; })));
    }
    dialog.append(h("h2", { textContent: "Suggested for today" }), said, list,
      h("div", { className: "actions" },
        h("a", { href: "/shepherds/#aims", textContent: "See all suggestions", onclick: close }),
        h("button", { type: "button", textContent: "Close", onclick: close })));
    dialog.addEventListener("cancel", close);
    addEventListener("store", draw);
    document.body.append(dialog);
    draw();
    dialog.showModal();
    dialog.scrollTop = 0; // so that the first suggestion is in view
  }

  function check() {
    if (document.visibilityState !== "visible" || document.querySelector("dialog[open]")) return;
    const routine = routineOf(store.get("routine"));
    if (routine.endOfDayOn === false || (routine.goalShepherdOn === false && routine.taskShepherdOn === false)) return;
    const now = new Date(), today = keyOf(now);
    const slot = popupSlot(routine, shiftOf(store.get("shifts"), today), today, now.getHours() * 60 + now.getMinutes());
    const prefs = store.get("prefs") || {};
    if (!slot || prefs.suggestionPopup === slot) return;
    // Marked as it is shown, so that it comes once, whichever link is followed from it.
    store.set("prefs", { ...prefs, suggestionPopup: slot });
    // A Shepherd that is off pops nothing up.
    const top = shepherdSuggestions.all(now).suggestions.filter(s => routine[s.aim === "tasks" ? "taskShepherdOn" : "goalShepherdOn"] !== false)
      .slice(0, TOP).map(s => s.key);
    if (top.length) show(top);
  }
  check();
  setInterval(check, 60000);
  document.addEventListener("visibilitychange", check);
})();
