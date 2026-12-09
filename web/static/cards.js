// Cards that can be dragged into any order, on the Events and Goals pages.
// "keepOrder" is called with the list once a card has moved within it.

// Drags the card on a touchscreen, and moves it with the arrow keys.
function gripFor(item, title, keepOrder) {
  const grip = Object.assign(document.createElement("button"), { type: "button", className: "grip", textContent: "⠿",
    title: "Drag to move", ariaLabel: `Move ${title} (arrow keys)` });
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
  return grip;
}

// A mouse can drag a card from anywhere on it; a finger only from the grip, so
// that swiping over the cards still scrolls the page.
function startDrag(item, event, keepOrder) {
  const grip = event.target.closest(".grip");
  if (event.button !== 0 || (!grip && (event.pointerType !== "mouse" || event.target.closest("button, details, select, .confirm")))) return;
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
