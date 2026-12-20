// About two hours before bed time (from the routine), asks about what is left undone of the day: events on the
// calendar for the day, and to-dos due that day. Each can be marked done, or put off to the next day. If the page was
// not open then, it asks when next opened, about the days since it last asked. Needs plan-core.js and timeline-core.js.
(() => {
  const h = (tag, props = {}, ...kids) => { const node = Object.assign(document.createElement(tag), props); node.append(...kids); return node; };
  const tasks = () => (store.get("tasks") || []).map(t => upgrade(t, () => crypto.randomUUID()));
  const asked = () => (store.get("prefs") || {}).endOfDay || "";
  const markAsked = day => store.set("prefs", { ...(store.get("prefs") || {}), endOfDay: day });
  const say = day => dateOf(day).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });

  function save(next) {
    store.set("tasks", next);
    // The pages show their lists again.
    dispatchEvent(new CustomEvent("store", { detail: "tasks" }));
  }
  const change = (entry, edit) => save(tasks().map(t => t.id === entry.task.id ? edit(t) : t));

  function ask(entries, upTo) {
    const dialog = h("dialog", { id: "end-of-day", className: "end-of-day" });
    const list = h("ul", { className: "items" });
    const finish = () => { markAsked(upTo); dialog.close(); dialog.remove(); };
    const check = () => { if (!list.children.length) finish(); };
    const rows = entries.map(entry => {
      const day = entry.place?.date ?? entry.task.due, next = addDays(day, 1);
      const row = h("li", { className: "item" });
      const gone = () => { row.remove(); check(); };
      row.append(h("span", { className: "name", textContent: entry.task.title.split("\n")[0] }),
        h("small", { className: "muted", textContent: `${entry.kind === "todo" ? "To finish by" : "On"} ${say(day)}${entry.place?.time || (entry.kind === "todo" && entry.task.dueTime) ? ` ${entry.place?.time || entry.task.dueTime}` : ""}` }),
        h("span", { className: "actions" },
          h("button", { type: "button", className: "primary", textContent: "Done", onclick: () => { change(entry, t => withDone(t, entry.place?.id, entry.place?.date, true)); gone(); } }),
          h("button", { type: "button", textContent: `Next day (${say(next)})`, onclick: () => { change(entry, t => deferred(t, entry, next)); gone(); } })));
      return { row, entry, next };
    });
    list.append(...rows.map(r => r.row));
    dialog.append(h("h2", { textContent: "Not marked done today" }),
      h("p", { className: "muted", textContent: "Mark each as done, or put it off to the next day." }), list,
      h("div", { className: "actions" },
        h("button", { type: "button", textContent: "Put all off to the next day", onclick: () => {
          const pending = rows.filter(r => r.row.isConnected);
          save(tasks().map(t => { const r = pending.find(p => p.entry.task.id === t.id); return r ? deferred(t, r.entry, r.next) : t; }));
          finish();
        } }),
        h("button", { type: "button", textContent: "Leave them as they are", onclick: finish })));
    dialog.addEventListener("cancel", finish);
    document.body.append(dialog);
    dialog.showModal();
  }

  function check() {
    if (document.querySelector("dialog[open]")) return;
    const now = new Date(), today = keyOf(now);
    // The days not yet asked about: up to today once it is time, else up to yesterday.
    const upTo = now.getHours() * 60 + now.getMinutes() >= askMinute((store.get("routine") || {}).bed, (store.get("routine") || {}).endOfDayBefore) ? today : addDays(today, -1);
    const from = asked() ? addDays(asked(), 1) : upTo;
    if (from > upTo) return;
    // Turned off (the Goal Shepherd's tab): the days are passed over, so that turning it on again brings no backlog.
    if ((store.get("routine") || {}).endOfDayOn === false) return markAsked(upTo);
    const entries = dueOn(tasks(), from, upTo);
    if (!entries.length) return markAsked(upTo);
    ask(entries, upTo);
  }
  check();
  setInterval(check, 60000);
})();
