// The calendar that meeting times are painted on, looking like the Plan page's. Times are
// counted in quarter hours since 1970, and shown in this browser's own time zone.
// Uses the date functions of plan-core.js.

const QUARTER_MS = 15 * 60000;
const HOUR_PX = 64;
const quarterAt = (key, minute) => { const d = dateOf(key); return Math.floor(new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, minute).getTime() / QUARTER_MS); };
const clockOf = q => { const d = new Date(q * QUARTER_MS); return timeOf(d.getHours() * 60 + d.getMinutes()); };

// [[start, end]] in minutes, to a set of quarters and back.
const quartersOf = slots => new Set(slots.flatMap(([a, b]) => Array.from({ length: (b - a) / 15 }, (_, i) => a / 15 + i)));
function slotsOf(set) {
  const out = [];
  for (const q of [...set].sort((a, b) => a - b)) {
    if (out.length && out.at(-1)[1] === q * 15) out.at(-1)[1] += 15;
    else out.push([q * 15, q * 15 + 15]);
  }
  return out;
}
const slotText = ([a, b]) => `${new Date(a * 60000).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short", year: "numeric" })}, ${clockOf(a / 15)} to ${clockOf(b / 15)}`;

// options: busy and offered (sets of quarters), painted (a set, changed by painting), canPaint(q),
// onChange(), and start (a day to show first).
function paintCalendar(options) {
  const $ = id => document.getElementById(id);
  let view = matchMedia("(max-width: 820px)").matches ? "day" : "week";
  let cursor = options.start || keyOf(new Date());
  const make = (tag, className, textContent = "") => Object.assign(document.createElement(tag), { className, textContent });
  const format = (key, o) => dateOf(key).toLocaleDateString(undefined, o);

  function blocks(column, key) {
    const day = Array.from({ length: 96 }, (_, i) => quarterAt(key, i * 15));
    const add = (set, kind, label) => {
      for (let i = 0; i < 96; i++) {
        if (!set.has(day[i])) continue;
        let end = i + 1;
        while (end < 96 && set.has(day[end])) end++;
        const node = make("div", `meet-block ${kind}`, label(day[i], day[end - 1] + 1));
        node.style.top = `${i / 4 * HOUR_PX}px`;
        node.style.height = `${(end - i) / 4 * HOUR_PX - 1}px`;
        column.append(node);
        i = end - 1;
      }
    };
    add(options.busy, "busy", () => "");
    add(options.offered, "offered", () => "");
    add(options.painted, "painted", (a, b) => `${clockOf(a)} to ${clockOf(b)}`);
  }

  function render() {
    for (const node of $("views").children) node.toggleAttribute("aria-current", node.value === view);
    const monday = addDays(cursor, -((weekdayOf(cursor) + 6) % 7));
    const keys = view === "week" ? [0, 1, 2, 3, 4, 5, 6].map(i => addDays(monday, i)) : [cursor];
    $("range").textContent = view === "day" ? format(cursor, { weekday: "long", day: "numeric", month: "long" })
      : `${format(monday, { day: "numeric", month: "short" })} to ${format(addDays(monday, 6), { day: "numeric", month: "short", year: "numeric" })}`;
    const head = make("div", "line head");
    head.append(make("span", "hours"));
    const body = make("div", "line");
    const hours = make("div", "hours");
    for (let h = 0; h < 24; h++) {
      const label = make("span", "", timeOf(h * 60));
      label.style.height = `${HOUR_PX}px`;
      hours.append(label);
    }
    body.append(hours);
    for (const key of keys) {
      const today = key === keyOf(new Date()) ? " is-today" : "";
      const title = make("button", `col${today}`, format(key, { weekday: "short", day: "numeric" }));
      title.type = "button";
      title.onclick = () => { cursor = key; view = "day"; render(); };
      head.append(title);
      const column = make("div", `col times${today}`);
      column.dataset.key = key;
      for (let h = 0; h < 24; h++) column.append(make("div", "slot"));
      blocks(column, key);
      column.onpointerdown = paint;
      body.append(column);
    }
    const scroller = make("div", "scroll");
    scroller.append(body);
    const grid = make("div", `timegrid paint-grid days-${keys.length}`);
    grid.append(head, scroller);
    const old = $("grid").querySelector(".scroll");
    const at = old ? old.scrollTop : 7 * HOUR_PX;
    $("grid").replaceChildren(grid);
    scroller.scrollTop = at;
  }

  // The quarter under the pointer, or null off the calendar.
  function under(event) {
    const column = document.elementFromPoint(event.clientX, event.clientY)?.closest(".col.times");
    if (!column) return null;
    const i = Math.max(0, Math.min(95, Math.floor((event.clientY - column.getBoundingClientRect().top) / HOUR_PX * 4)));
    return quarterAt(column.dataset.key, i * 15);
  }

  // A stroke paints, or erases if it begins on a painted time. It fills the quarters the
  // pointer skipped over, in the same day.
  function paint(event) {
    if (event.button !== 0) return;
    event.preventDefault();
    let last = under(event);
    if (last === null) return;
    const erasing = options.painted.has(last);
    const stroke = e => {
      const q = under(e);
      if (q === null) return;
      const [a, b] = Math.abs(q - last) < 96 ? [Math.min(q, last), Math.max(q, last)] : [q, q];
      for (let i = a; i <= b; i++) {
        if (erasing) options.painted.delete(i);
        else if (options.canPaint(i)) options.painted.add(i);
      }
      last = q;
      render();
      options.onChange?.();
    };
    stroke(event);
    const end = () => { removeEventListener("pointermove", stroke); removeEventListener("pointerup", end); removeEventListener("pointercancel", end); };
    addEventListener("pointermove", stroke);
    addEventListener("pointerup", end);
    addEventListener("pointercancel", end);
  }

  for (const [value, name] of [["day", "Day"], ["week", "Week"]]) {
    const b = make("button", "", name);
    Object.assign(b, { type: "button", value, onclick: () => { view = value; render(); } });
    $("views").append(b);
  }
  const step = n => { cursor = addDays(cursor, n * (view === "week" ? 7 : 1)); render(); };
  $("prev").onclick = () => step(-1);
  $("next").onclick = () => step(1);
  $("today").onclick = () => { cursor = keyOf(new Date()); render(); };
  render();
  return { render, show: key => { cursor = key; render(); } };
}
