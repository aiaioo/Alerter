// The Goals page: the Plan page's to-dos as cards. They share its storage.

const $ = id => document.getElementById(id);
const STORE = "minclutter-plan";
const TRASH = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" ' +
  'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M5 7l1 13h12l1-13M9 7V4h6v3"/></svg>';

function element(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function load() {
  try { return (JSON.parse(localStorage.getItem(STORE)) || []).map(t => upgrade(t, () => crypto.randomUUID())); } catch { return []; }
}

const shortDay = key => dateOf(key).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });

function summary(task, today, minutes) {
  const parts = task.repeat === "once" ? [] : [REPEATS[task.repeat]];
  if (task.repeat === "once" && task.due) {
    const late = isOverdue(task, today, minutes);
    parts.push(`${late ? "Was due" : "Finish by"} ${shortDay(task.due)}${task.dueTime ? ` ${task.dueTime}` : ""}`);
  }
  const at = nextOccurrence(task, today);
  parts.push(at ? `${at.date < today ? "Was on" : "On"} ${shortDay(at.date)}${at.time ? ` ${at.time}` : ""}` : "Not on calendar");
  return parts.join(" · ");
}

function card(task) {
  const now = new Date();
  const today = keyOf(now), minutes = now.getHours() * 60 + now.getMinutes();
  const href = `${$("goals").dataset.plan}#todo=${encodeURIComponent(task.id)}`;
  const picture = element("a", { className: "thumb", href, tabIndex: -1 },
    element("span", { className: "letter", textContent: task.repeat !== "once" ? "↻" : [...task.title][0].toUpperCase() }));
  picture.setAttribute("aria-hidden", "true");
  const name = element("a", { className: "name", href, textContent: task.title });
  const meta = element("span", { className: isOverdue(task, today, minutes) ? "late" : "muted", textContent: summary(task, today, minutes) });
  const item = element("li", { className: "item" });
  const show = () => {
    const remove = element("button", { type: "button", className: "icon", title: "Delete", ariaLabel: `Delete ${task.title}`, onclick: () => {
      const cancel = element("button", { type: "button", textContent: "Cancel", onclick: show });
      const confirm = element("button", { type: "button", className: "danger", textContent: "Delete", onclick: () => {
        localStorage.setItem(STORE, JSON.stringify(load().filter(t => t.id !== task.id)));
        render();
      } });
      item.append(element("span", { className: "confirm", role: "alert" },
        element("span", { textContent: "Delete this to-do and its scheduled times?" }), confirm, cancel));
      remove.disabled = true;
      cancel.focus();
    } });
    remove.innerHTML = TRASH;
    item.replaceChildren(picture, name, element("div", { className: "row" }, element("span", { className: "details" }, meta), remove));
  };
  show();
  return item;
}

function render() {
  const tasks = load();
  const finished = tasks.filter(t => t.repeat === "once" && t.done);
  const order = t => `${t.due || "9999"} ${t.dueTime || "24"}`;
  const open = tasks.filter(t => !finished.includes(t)).sort((a, b) => order(a).localeCompare(order(b)));
  $("goals").replaceChildren(...open.map(card));
  $("done").replaceChildren(...finished.map(card));
  $("finished").hidden = !finished.length;
  $("empty").hidden = tasks.length > 0;
}

addEventListener("storage", event => { if (event.key === STORE) render(); });
render();
