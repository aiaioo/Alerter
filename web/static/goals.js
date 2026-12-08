// The Goals page: the Plan page's to-dos as cards. They share its storage, where
// new ones are added at the end, so the cards show it back to front. Dragging a
// card rewrites that order.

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
  const picture = element("a", { className: "thumb", href, tabIndex: -1, draggable: false },
    element("span", { className: "letter", textContent: task.repeat !== "once" ? "↻" : [...task.title][0].toUpperCase() }));
  picture.setAttribute("aria-hidden", "true");
  const name = element("a", { className: "name", href, textContent: task.title, draggable: false });
  const meta = element("span", { className: isOverdue(task, today, minutes) ? "late" : "muted", textContent: summary(task, today, minutes) });
  const item = element("li", { className: "item" });
  item.dataset.id = task.id;
  // Drags the card on a touchscreen, and moves it with the arrow keys.
  const grip = element("button", { type: "button", className: "grip", textContent: "⠿", title: "Drag to move",
    ariaLabel: `Move ${task.title} (arrow keys)` });
  grip.onkeydown = event => {
    const back = ["ArrowLeft", "ArrowUp"].includes(event.key);
    if (!back && !["ArrowRight", "ArrowDown"].includes(event.key)) return;
    event.preventDefault();
    const other = back ? item.previousElementSibling : item.nextElementSibling;
    if (!other) return;
    other[back ? "before" : "after"](item);
    keepOrder(item.parentElement);
    grip.focus();
  };
  item.onpointerdown = event => startDrag(item, event);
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
    item.replaceChildren(grip, picture, name, element("div", { className: "row" }, element("span", { className: "details" }, meta), remove));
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

// A mouse can drag a card from anywhere on it; a finger only from the grip, so
// that swiping over the cards still scrolls the page.
function startDrag(item, event) {
  const grip = event.target.closest(".grip");
  if (event.button !== 0 || (!grip && (event.pointerType !== "mouse" || event.target.closest("button, .confirm")))) return;
  const list = item.parentElement;
  const { clientX, clientY } = event;
  let dragging = false;
  const move = e => {
    if (!dragging && Math.hypot(e.clientX - clientX, e.clientY - clientY) < 6) return;
    dragging = true;
    item.classList.add("dragging");
    if (e.clientY < 60) scrollBy(0, -16);
    if (e.clientY > innerHeight - 60) scrollBy(0, 16);
    const over = document.elementFromPoint(e.clientX, e.clientY)?.closest(".item");
    if (!over || over === item || over.parentElement !== list) return;
    const cards = [...list.children];
    over[cards.indexOf(item) < cards.indexOf(over) ? "after" : "before"](item);
  };
  const end = () => {
    removeEventListener("pointermove", move);
    removeEventListener("pointerup", end);
    removeEventListener("pointercancel", end);
    if (!dragging) return;
    item.classList.remove("dragging");
    keepOrder(list);
    // Letting go over a link must not follow it.
    const swallow = e => { e.preventDefault(); e.stopPropagation(); };
    addEventListener("click", swallow, { capture: true, once: true });
    setTimeout(() => removeEventListener("click", swallow, { capture: true }));
  };
  addEventListener("pointermove", move);
  addEventListener("pointerup", end);
  addEventListener("pointercancel", end);
}

function render() {
  const tasks = load().reverse();
  const finished = tasks.filter(t => t.repeat === "once" && t.done);
  const open = tasks.filter(t => !finished.includes(t));
  $("goals").replaceChildren(...open.map(card));
  $("done").replaceChildren(...finished.map(card));
  $("finished").hidden = !finished.length;
  $("empty").hidden = tasks.length > 0;
}

addEventListener("storage", event => { if (event.key === STORE) render(); });
render();
