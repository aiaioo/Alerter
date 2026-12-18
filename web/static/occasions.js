// The Plan page's lists of birthdays, anniversaries and festivals, kept for good whatever happens to the events on the
// calendar; and a form to add one. (They were on the Events page.) Runs after plan.js, whose `tasks`, `commit` and
// `element` it uses.
(() => {
  const GLYPHS = { birthday: "🎂", anniversary: "💍", festival: "🎉" };
  const glyphOf = (kind, dead) => (dead && kind === "anniversary" ? "🕯️" : GLYPHS[kind]);
  const SORTS = { birthday: "Birthday", anniversary: "Wedding anniversary", death: "Death anniversary" };
  const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  const closed = new Set(); // the lists folded away
  let festivalsOpen = false;
  const $o = id => document.getElementById(id);
  $o("o-month").append(...MONTHS.map((name, i) => element("option", { value: i + 1, textContent: name })));

  // A question shown on a card in place of its buttons, with Cancel to put them back.
  function ask(item, show, question, yes, label, danger) {
    item.querySelector(".confirm")?.remove();
    const cancel = element("button", { type: "button", textContent: "Cancel", onclick: show });
    const confirm = element("button", { type: "button", className: danger ? "danger" : "primary", textContent: label, onclick: yes });
    item.append(element("span", { className: "confirm", role: "alert" }, element("span", { textContent: question }), confirm, cancel));
    cancel.focus();
  }

  function card(record, today) {
    const next = nextOccasionDay(record, today);
    const years = record.year ? Number(next.slice(0, 4)) - record.year : 0;
    const when = `${record.what === "death" ? "Death anniversary · " : ""}${shortDay(next)}${next === today ? " (today)" : ""}${years > 0 ? ` · ${record.kind === "birthday" ? "turns" : "year"} ${years}` : ""}`;
    const item = element("li", { className: "item" });
    const show = () => {
      const remove = element("button", { type: "button", className: "icon", textContent: "✕", title: "Delete", ariaLabel: `Delete ${record.name}'s ${record.kind}`,
        onclick: () => ask(item, show, `Delete ${record.name}'s ${record.kind}, and its dates on the calendar?`, () => erase(record), "Delete", true) });
      const current = record.what === "death" ? "death" : record.kind;
      const change = element("select", { ariaLabel: `Change the sort of ${record.name}'s ${record.kind}`, title: "Change the sort", onchange: () => {
        const sort = change.value;
        if (!sort) return;
        ask(item, show, `Change ${record.name}'s ${SORTS[current].toLowerCase()} to a ${SORTS[sort].toLowerCase()}?`, () => resort(record, sort), "Change");
      } }, element("option", { value: "", textContent: "Change to…" }),
        ...Object.entries(SORTS).filter(([value]) => value !== current).map(([value, text]) => element("option", { value, textContent: text })));
      item.replaceChildren(element("span", { className: "thumb", ariaHidden: "true" }, element("span", { className: "letter", textContent: glyphOf(record.kind, record.what === "death") })),
        element("span", { className: "name", textContent: record.name }),
        element("div", { className: "row" }, element("span", { className: "when muted", textContent: when }), change, remove));
    };
    show();
    return item;
  }

  // An entry made another sort: the same person and day under a new id; the old id is ignored from now on, so that
  // Google's event with the old reading doesn't bring it back.
  function resort(record, sort) {
    if (!SORTS[sort]) return;
    const kind = sort === "birthday" ? "birthday" : "anniversary";
    const what = sort === "death" ? "death" : "";
    const id = `${what || kind}|${record.name.toLowerCase()}|${String(record.month).padStart(2, "0")}-${String(record.day).padStart(2, "0")}`;
    const { what: _old, ...rest } = record;
    const prefs = store.get("prefs") || {};
    store.set("prefs", { ...prefs, occasionsIgnored: [...new Set([...(prefs.occasionsIgnored || []).filter(i => i !== id), record.id])] });
    const others = (store.get("occasions") || []).filter(r => r.id !== record.id);
    store.set("occasions", others.some(r => r.id === id) ? others : [...others, { ...rest, id, kind, ...(what && { what }) }]);
    draw();
  }

  // Taken off the list, never put back by Google Calendar, and off the calendar too.
  function erase(record) {
    const prefs = store.get("prefs") || {};
    store.set("prefs", { ...prefs, occasionsIgnored: [...new Set([...(prefs.occasionsIgnored || []), record.id])] });
    store.set("occasions", (store.get("occasions") || []).filter(r => r.id !== record.id));
    const doomed = new Set(tasksOfOccasion(tasks, record.id).map(t => t.id));
    if (doomed.size) commit(tasks.filter(t => !doomed.has(t.id)), `${record.name}: taken off the calendar`);
    draw();
  }

  // Festivals: the coming ones by date, the ones gone by folded away below. Each is an event of its own on its own day.
  function festivals() {
    const today = keyOf(new Date());
    const list = tasks.filter(t => kindOf(t) === "festival").map(t => ({ t, date: nextOccurrence(t, today)?.date || "" }));
    const coming = list.filter(o => o.date >= today).sort((a, b) => a.date.localeCompare(b.date));
    const gone = list.filter(o => o.date < today).sort((a, b) => b.date.localeCompare(a.date));
    const row = o => {
      const item = element("li", { className: "item" });
      const show = () => item.replaceChildren(element("span", { className: "name", textContent: o.t.title }),
        element("div", { className: "row" }, element("span", { className: "when muted", textContent: o.date ? shortDay(o.date) : "" }),
          element("button", { type: "button", className: "icon", textContent: "✕", title: "Delete", ariaLabel: `Delete ${o.t.title}`,
            onclick: () => ask(item, show, `Delete ${o.t.title}?`, () => { commit(tasks.filter(t => t.id !== o.t.id), `${o.t.title}: deleted`); draw(); }, "Delete", true) })));
      show();
      return item;
    };
    const nodes = [];
    if (coming.length) nodes.push(element("h4", { textContent: `Coming (${coming.length})` }), element("ul", { className: "items cards" }, ...coming.map(row)));
    if (gone.length) nodes.push(element("details", { open: festivalsOpen, ontoggle: event => { festivalsOpen = event.target.open; } },
      element("summary", { textContent: `Gone by (${gone.length})` }), element("ul", { className: "items cards" }, ...gone.map(row))));
    return list.length ? [element("h3", { textContent: "Festivals" }), ...nodes] : [];
  }

  function draw() {
    const today = keyOf(new Date());
    const records = updateOccasions(store, tasks);
    const sorts = { Birthdays: r => r.kind === "birthday", "Wedding anniversaries": r => r.kind === "anniversary" && r.what !== "death", "Death anniversaries": r => r.what === "death" };
    const lists = Object.entries(sorts).map(([title, is]) => [title, records.filter(is)
      .sort((a, b) => nextOccasionDay(a, today).localeCompare(nextOccasionDay(b, today)) || a.name.localeCompare(b.name))]).filter(([, list]) => list.length);
    $o("people-lists").replaceChildren(...(lists.length ? lists.map(([title, list]) =>
      element("details", { open: !closed.has(title), ontoggle: event => closed[event.target.open ? "delete" : "add"](title) },
        element("summary", { textContent: `${title} (${list.length})` }),
        element("ul", { className: "items cards" }, ...list.map(r => card(r, today))))) : [element("p", { className: "muted", textContent: "None yet." })]),
      ...festivals());
  }

  // A festival is an all day event of its own on its own day. Without a year, it is put on the next time that day comes.
  function addFestival(name, month, day, year, warn) {
    const today = keyOf(new Date());
    const on = y => `${y}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    year ||= Number(today.slice(0, 4)) + (on(Number(today.slice(0, 4))) < today ? 1 : 0);
    if (day > daysInMonth(year, month - 1)) return warn(`${MONTHS[month - 1]} ${year} has no day ${day}.`);
    if (tasks.some(t => kindOf(t) === "festival" && t.title.toLowerCase() === name.toLowerCase() && t.places.some(p => p.date === on(year)))) return warn("That one is already on the list.");
    const task = { id: crypto.randomUUID(), title: name, repeat: "once", length: 60, due: null, dueTime: null, done: false, details: null, kind: "festival", places: [] };
    commit([...tasks, addPlace(task, on(year), null, () => crypto.randomUUID())], `${name}: added`);
    warn("");
    $o("o-name").value = $o("o-day").value = $o("o-year").value = "";
    draw();
  }

  $o("add-occasion").onsubmit = event => {
    event.preventDefault();
    const name = $o("o-name").value.trim();
    const month = Number($o("o-month").value), day = Number($o("o-day").value);
    const year = $o("o-year").value ? Number($o("o-year").value) : null;
    const warn = text => { $o("o-warning").textContent = text; $o("o-warning").hidden = !text; };
    const chosen = $o("o-kind").value;
    if (!name) return warn(chosen === "festival" ? "Write the name of the festival." : "Write who it is for.");
    if (!(day >= 1 && day <= daysInMonth(2024, month - 1))) return warn(`${MONTHS[month - 1]} has no day ${day || ""}.`.replace(" .", "."));
    if (chosen === "festival") return addFestival(name, month, day, year, warn);
    const kind = chosen === "birthday" ? "birthday" : "anniversary";
    const what = chosen === "death" ? "death" : "";
    const id = `${what || kind}|${name.toLowerCase()}|${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    const records = store.get("occasions") || [];
    if (records.some(r => r.id === id)) return warn("That one is already on the list.");
    // One added by hand is wanted again even if it was deleted before.
    const prefs = store.get("prefs") || {};
    if ((prefs.occasionsIgnored || []).includes(id)) store.set("prefs", { ...prefs, occasionsIgnored: prefs.occasionsIgnored.filter(i => i !== id) });
    store.set("occasions", [...records, { id, kind, ...(what && { what }), name, month, day, year, note: "", source: "manual", added: Date.now() }]);
    warn("");
    $o("o-name").value = $o("o-day").value = $o("o-year").value = "";
    draw();
  };

  addEventListener("store", event => { if (event.detail === "tasks" || event.detail === "occasions" || event.detail === "gcal") draw(); });
  draw();
})();
