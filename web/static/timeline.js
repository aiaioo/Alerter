// Draws a list of events down a timeline, like a list written on paper, a screenful at a time:
// the rest are drawn as the end of the list scrolls into view. Needs timeline-core.js, plan-core.js and
// an element() function from the page's own script.

const TIMELINE_CHUNK = 12;
const shownOf = {}; // How many of each list were drawn, so that drawing it again doesn't send it back to the top.

function dayMarker(key, mode, today) {
  if (key === null) return "No day yet";
  const say = dateOf(key).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short", year: "numeric" });
  if (key === today) return "Today";
  if (key === addDays(today, 1)) return "Tomorrow";
  return mode === "todos" || mode === "pending" ? (key < today ? `Overdue · ${say}` : say) : say;
}

// Adds a line to an event's box, above its buttons if it has them.
function addLine(item, node) {
  const buttons = item.querySelector(".task-actions");
  buttons ? item.insertBefore(node, buttons) : item.append(node);
}

// host: the box to draw in, with an id. rows: from timelineOf(). makeItem(task) gives the <li> of one event.
function drawTimeline(host, rows, makeItem, mode, today) {
  const list = element("ol", { className: "timeline cards" });
  const more = element("li", { className: "tl-more", ariaHidden: "true" });
  list.append(more);
  let drawn = 0, lastKey;
  const add = count => {
    for (const row of rows.slice(drawn, drawn + count)) {
      if (drawn === 0 || row.key !== lastKey) {
        const marker = element("li", { className: `tl-marker${row.key !== null && row.key < today && (mode === "todos" || mode === "pending") ? " late" : ""}` },
          element("span", { className: "tl-dot" }), element("span", { textContent: dayMarker(row.key, mode, today) }));
        list.insertBefore(marker, more);
      }
      const task = row.task, item = makeItem(task);
      item.classList.add("tl-item");
      const days = mode === "todos" ? effortDays(task) : 0;
      if (days > 1) item.classList.add("spans"), item.style.setProperty("--days", Math.min(days, 14));
      const notes = [];
      if (mode === "todos" && effortText(task)) notes.push(`Takes ${effortText(task)}${days > 1 && task.due ? ` · start by ${dateOf(startBy(task)).toLocaleDateString(undefined, { day: "numeric", month: "short" })}` : ""}`);
      if (isCollaborative(task)) notes.push(`With ${task.people.map(p => p.name || p.email).join(", ")}`);
      if (notes.length) addLine(item, element("small", { className: `tl-note${isCollaborative(task) ? " collab" : ""}`, textContent: (isCollaborative(task) ? "👥 " : "") + notes.join(" · ") }));
      list.insertBefore(item, more);
      lastKey = row.key;
      drawn++;
    }
    shownOf[host.id] = drawn;
    more.hidden = drawn >= rows.length;
  };
  add(Math.max(shownOf[host.id] || 0, TIMELINE_CHUNK));
  host.replaceChildren(list);
  if (more.hidden) return;
  if (typeof IntersectionObserver === "undefined") return add(rows.length);
  const watch = new IntersectionObserver(entries => {
    if (!entries.some(e => e.isIntersecting)) return;
    add(TIMELINE_CHUNK);
    if (more.hidden) return watch.disconnect();
    // Still in view: look again, as no change is seen otherwise.
    watch.unobserve(more);
    watch.observe(more);
  }, { rootMargin: "300px" });
  watch.observe(more);
}

// A two-tone capsule asking to be sure: the label in red (pressing it does the thing) and an ✕ to cancel.
function confirmCapsule(label, ok, cancel, what) {
  return element("span", { className: "pending-capsule", role: "group", ariaLabel: what },
    element("button", { type: "button", className: "confirm-move", textContent: label, onclick: ok }),
    element("button", { type: "button", className: "cancel-move", textContent: "✕", ariaLabel: "Cancel", title: "Cancel", onclick: cancel }));
}
