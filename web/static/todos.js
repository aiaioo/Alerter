// The To-dos page: the Plan page's to-dos as cards. They share its storage, where
// new ones are added at the end, so the cards show it back to front. Dragging a
// card rewrites that order.

const $ = id => document.getElementById(id);
const STORE = "minclutter-plan";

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
  const href = `${$("open").dataset.plan}#todo=${encodeURIComponent(task.id)}`;
  const picture = element("a", { className: "thumb", href, tabIndex: -1, draggable: false },
    element("span", { className: "letter", textContent: task.repeat !== "once" ? "↻" : [...task.title][0].toUpperCase() }));
  picture.setAttribute("aria-hidden", "true");
  const name = element("a", { className: "name", href, textContent: task.title, draggable: false });
  const meta = element("span", { className: isOverdue(task, today, minutes) ? "late" : "muted", textContent: summary(task, today, minutes) });
  const item = element("li", { className: "item" });
  item.dataset.id = task.id;
  const grip = gripFor(item, task.title, keepOrder);
  item.onpointerdown = event => startDrag(item, event, keepOrder);
  const show = () => {
    const remove = element("button", { type: "button", className: "close", textContent: "✕", title: "Delete", ariaLabel: `Delete ${task.title}`, onclick: () => {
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
    item.replaceChildren(picture, name, meta, element("span", { className: "notch left" }, grip),
      element("span", { className: "notch right" }, remove));
  };
  show();
  return item;
}

// Saves the order the cards of one list are now in.
function keepOrder(list) {
  const tasks = load();
  const ids = [...list.children].map(node => node.dataset.id).reverse();
  const moved = ids.map(id => tasks.find(t => t.id === id)).filter(Boolean);
  // The other list's tasks stay where they are.
  localStorage.setItem(STORE, JSON.stringify(tasks.map(t => ids.includes(t.id) ? moved.shift() : t)));
}

function render() {
  const tasks = load().reverse();
  const finished = tasks.filter(t => t.repeat === "once" && t.done);
  const open = tasks.filter(t => !finished.includes(t));
  $("open").replaceChildren(...open.map(card));
  $("done").replaceChildren(...finished.map(card));
  $("finished").hidden = !finished.length;
  $("empty").hidden = tasks.length > 0;
}

addEventListener("storage", event => { if (event.key === STORE) render(); });
render();
