// The calendar that meeting times are painted on, looking like the Plan page's. Times are
// counted in quarter hours since 1970, and shown in this browser's own time zone unless
// setZone chooses another.
// Uses the date functions of plan-core.js.

const QUARTER_MS = 15 * 60000;
const HOUR_PX = 64;
let shownZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
let clock, known; // The zone's clock, and the quarters already worked out in it.
function setZone(zone) {
  clock = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
  shownZone = zone;
  known = new Map();
}
setZone(shownZone);
// The day and time a moment is in the zone, as { year, month, day, hour, minute }.
const partsOf = ms => Object.fromEntries(clock.formatToParts(ms).map(p => [p.type, Number(p.value)]));
const dayKey = ms => { const p = partsOf(ms); return `${p.year}-${pad(p.month)}-${pad(p.day)}`; };
// How far the zone's clock is ahead of UTC at a moment.
const aheadAt = ms => { const p = partsOf(ms); return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - Math.floor(ms / 60000) * 60000; };

// The quarter at a day and minute of the zone's clock. The offset is looked up twice, since it
// may differ between the first guess and the answer when the clocks change.
function quarterAt(key, minute) {
  const id = `${key} ${minute}`;
  if (!known.has(id)) {
    const [y, m, d] = key.split("-").map(Number), wall = Date.UTC(y, m - 1, d, 0, minute);
    known.set(id, Math.floor((wall - aheadAt(wall - aheadAt(wall))) / QUARTER_MS));
  }
  return known.get(id);
}
const clockOf = q => { const p = partsOf(q * QUARTER_MS); return timeOf(p.hour * 60 + p.minute); };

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
const slotText = ([a, b]) => `${new Date(a * 60000).toLocaleDateString(undefined, { timeZone: shownZone, weekday: "short", day: "numeric", month: "short", year: "numeric" })}, ${clockOf(a / 15)} to ${clockOf(b / 15)}`;

// A small calendar of slots, only to be looked at: a week to a table, Monday first, with just
// the hours that have something in them. confirmed, if given, is the [start, end] settled on, drawn
// over them; it need not be among them, as when other times were accepted.
function miniCalendar(slots, confirmed) {
  const make = (tag, className, textContent = "") => Object.assign(document.createElement(tag), { className, textContent });
  const format = (key, o) => dateOf(key).toLocaleDateString(undefined, o);
  const mondayOf = key => addDays(key, -((weekdayOf(key) + 6) % 7));
  // Each day's stretches, as quarters of the day; one that runs past midnight is on both days.
  const byDay = list => {
    const days = new Map();
    for (const q of [...quartersOf(list)].sort((a, b) => a - b)) {
      const p = partsOf(q * QUARTER_MS), key = dayKey(q * QUARTER_MS), i = p.hour * 4 + p.minute / 15;
      const runs = days.get(key) ?? days.set(key, []).get(key);
      if (runs.at(-1)?.end === i) runs.at(-1).end++;
      else runs.push({ start: i, end: i + 1 });
    }
    return days;
  };
  const proposed = byDay(slots), settled = byDay(confirmed ? [confirmed] : []);
  const all = [...proposed.values(), ...settled.values()].flat();
  const first = Math.floor(Math.min(...all.map(r => r.start)) / 4) * 4, last = Math.ceil(Math.max(...all.map(r => r.end)) / 4) * 4;
  const node = make("div", "proposal-calendar");
  node.setAttribute("role", "img");
  node.setAttribute("aria-label", `Proposed times: ${slots.map(slotText).join("; ")}${confirmed ? `. Confirmed: ${slotText(confirmed)}` : ""}`);
  for (const monday of [...new Set([...proposed.keys(), ...settled.keys()].sort().map(mondayOf))]) {
    const week = make("div", "proposal-week");
    week.style.setProperty("--hours", (last - first) / 4);
    const hours = make("div", "proposal-hours");
    hours.append(make("b", ""));
    for (let i = first; i < last; i += 4) hours.append(make("span", "", timeOf(i * 15)));
    week.append(hours);
    for (let n = 0; n < 7; n++) {
      const key = addDays(monday, n);
      const column = make("div", "proposal-day");
      const body = make("div", "proposal-times");
      const runs = [[proposed, "", ""], [settled, "confirmed", "Confirmed: "]].flatMap(([days, kind, said]) => (days.get(key) ?? []).map(r => ({ ...r, kind, said })));
      for (const { start, end, kind, said } of runs) {
        const block = make("i", kind);
        block.style.top = `${(start - first) / (last - first) * 100}%`;
        block.style.height = `${(end - start) / (last - first) * 100}%`;
        block.title = `${said}${format(key, { weekday: "short", day: "numeric", month: "short" })}, ${timeOf(start * 15)} to ${timeOf(end * 15)}`;
        body.append(block);
      }
      column.append(make("b", "", format(key, { weekday: "narrow" }) + " " + format(key, { day: "numeric" })), body);
      week.append(column);
    }
    node.append(make("small", "muted", `${format(monday, { day: "numeric", month: "short" })} to ${format(addDays(monday, 6), { day: "numeric", month: "short", year: "numeric" })}`), week);
  }
  return node;
}

// A tile of dots scattered at random, the same every time for one seed. Each proposal has its
// own, so that where several lie over one another the dots add up and the time looks darker.
function dotTile(seed) {
  let n = (seed * 2654435761) % 2147483647 || 1;
  const random = () => (n = n * 48271 % 2147483647) / 2147483647;
  // One dot to a cell of the tile, anywhere in it, so that they are random without bunching.
  const dots = Array.from({ length: 36 }, (_, i) =>
    `<circle cx="${(i % 6 * 10 + 2 + random() * 6).toFixed(1)}" cy="${(Math.floor(i / 6) * 10 + 2 + random() * 6).toFixed(1)}" r="1.7"/>`);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="60" height="60" fill="#168a47">${dots.join("")}</svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
}

// options: dotted (a list of { seed, set }, times to shade with dots, one layer to each), busy and offered (sets of quarters), painted (a set, changed by painting), canPaint(q),
// onChange(), start (a day to show first), editable (false to show no painting tools), and brush (the quarters a
// stroke of paint covers at least; the eraser always works a quarter at a time).
function paintCalendar(options) {
  const $ = id => document.getElementById(id);
  let view = matchMedia("(max-width: 820px)").matches ? "day" : "week";
  let cursor = options.start || dayKey(Date.now());
  let erasing = false;
  const before = []; // The painted times as they were before each stroke, for Undo.
  let shown = ""; // The days and time zone the hours were last scrolled for.
  const make = (tag, className, textContent = "") => Object.assign(document.createElement(tag), { className, textContent });
  const format = (key, o) => dateOf(key).toLocaleDateString(undefined, o);

  function blocks(column, key, paintedOnly) {
    const day = Array.from({ length: 96 }, (_, i) => quarterAt(key, i * 15));
    let made = []; // The blocks of the last add.
    const add = (set, kind, label) => {
      made = [];
      for (let i = 0; i < 96; i++) {
        if (!set.has(day[i])) continue;
        let end = i + 1;
        while (end < 96 && set.has(day[end])) end++;
        const node = make("div", `meet-block ${kind}`, label(day[i], day[end - 1] + 1));
        node.style.top = `${i / 4 * HOUR_PX}px`;
        node.style.height = `${(end - i) / 4 * HOUR_PX - 1}px`;
        column.append(node);
        made.push(node);
        i = end - 1;
      }
    };
    if (!paintedOnly) {
      add(options.busy, "busy", () => "");
      add(options.offered, "offered", () => "");
      for (const { seed, set } of options.dotted ?? []) {
        add(set, "dotted", () => "");
        for (const node of made) node.style.backgroundImage = dotTile(seed);
      }
    }
    add(options.painted, "painted", (a, b) => `${clockOf(a)} to ${clockOf(b)}`);
  }

  function repaint() {
    for (const column of $("grid").querySelectorAll(".col.times")) {
      for (const node of column.querySelectorAll(".meet-block.painted")) node.remove();
      blocks(column, column.dataset.key, true);
    }
  }

  function render() {
    $("tool-paint").setAttribute("aria-pressed", !erasing);
    // As the Plan page's paint button: filled while painting, else glowing.
    $("tool-paint").classList.toggle("paint-glow", erasing);
    $("tool-paint").classList.toggle("primary", !erasing);
    $("tool-erase").setAttribute("aria-pressed", erasing);
    $("tool-undo").disabled = !before.length;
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
      const today = key === dayKey(Date.now()) ? " is-today" : "";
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
    const grid = make("div", `timegrid paint-grid days-${keys.length}${erasing ? " erasing" : ""}`);
    grid.append(head, scroller);
    const old = $("grid").querySelector(".scroll");
    // On coming to other days, or another time zone, the hours scroll to the first time proposed
    // or painted on them, with an hour to spare above; else they stay where they were.
    let at = old ? old.scrollTop : 7 * HOUR_PX;
    if (shown !== `${keys} ${shownZone}`) {
      shown = `${keys} ${shownZone}`;
      const firsts = keys.map(key => Array.from({ length: 96 }, (_, i) => quarterAt(key, i * 15)).findIndex(q => options.offered.has(q) || options.painted.has(q))).filter(i => i >= 0);
      if (firsts.length) at = Math.max(0, Math.min(...firsts) / 4 - 1) * HOUR_PX;
    }
    $("grid").replaceChildren(grid);
    scroller.scrollTop = at;
  }

  // The day and quarter of it under the pointer, or null off the calendar.
  function under(event) {
    const column = document.elementFromPoint(event.clientX, event.clientY)?.closest(".col.times");
    if (!column) return null;
    const i = Math.max(0, Math.min(95, Math.floor((event.clientY - column.getBoundingClientRect().top) / HOUR_PX * 4)));
    return { key: column.dataset.key, i };
  }

  // A stroke paints, or erases with the eraser, the rectangle from where it began to where the
  // pointer is: down a day for a stretch of time, across for the same time on several days.
  function paint(event) {
    if (event.button !== 0) return;
    event.preventDefault();
    const from = under(event);
    if (!from) return;
    const was = new Set(options.painted);
    // The brush paints downward from the quarter pressed, or starts earlier if that is what it
    // takes to fit, as at the end of an open stretch.
    const size = erasing ? 1 : options.brush || 1;
    const fits = start => start >= 0 && start + size <= 96 && Array.from({ length: size }, (_, n) => options.canPaint(quarterAt(from.key, (start + n) * 15))).every(Boolean);
    const start = Array.from({ length: size }, (_, n) => from.i - n).find(fits) ?? from.i;
    let at = event;
    const drag = edgeScroller(event, () => stroke(at));
    const moving = e => {
      at = e;
      drag.move(e);
      stroke(e);
    };
    const stroke = e => {
      const to = under(e);
      if (!to) return;
      const [first, last] = [from.key, to.key].sort(), top = Math.min(start, to.i), bottom = Math.min(95, Math.max(start + size - 1, to.i));
      // Worked out afresh from before the stroke, so that drawing back takes back.
      options.painted.clear();
      for (const q of was) options.painted.add(q);
      for (let key = first; key <= last; key = addDays(key, 1)) {
        for (let i = top; i <= bottom; i++) {
          const q = quarterAt(key, i * 15);
          if (erasing) options.painted.delete(q);
          else if (options.canPaint(q)) options.painted.add(q);
        }
      }
      repaint();
      options.onChange?.();
    };
    stroke(event);
    const end = () => {
      drag.stop();
      removeEventListener("pointermove", moving); removeEventListener("pointerup", end); removeEventListener("pointercancel", end);
      // A stroke that changed nothing isn't a step to undo.
      if (was.size !== options.painted.size || [...was].some(q => !options.painted.has(q))) before.push(was);
      $("tool-undo").disabled = !before.length;
    };
    addEventListener("pointermove", moving);
    addEventListener("pointerup", end);
    addEventListener("pointercancel", end);
  }

  function undo() {
    const was = before.pop();
    if (!was) return;
    options.painted.clear();
    for (const q of was) if (!options.busy.has(q)) options.painted.add(q); // Some may have been taken since.
    render();
    options.onChange?.();
    // Flashes green, as on the Plan page, to show that the click worked.
    const button = $("tool-undo");
    button.classList.remove("flash");
    void button.offsetWidth; // So that the flash starts over.
    button.classList.add("flash");
  }
  $("paint-tools").hidden = options.editable === false;
  $("tool-paint").onclick = () => { erasing = false; render(); };
  $("tool-erase").onclick = () => { erasing = true; render(); };
  $("tool-undo").onclick = undo;

  for (const [value, name] of [["day", "Day"], ["week", "Week"]]) {
    const b = make("button", "", name);
    Object.assign(b, { type: "button", value, onclick: () => { view = value; render(); } });
    $("views").append(b);
  }
  const step = n => { cursor = addDays(cursor, n * (view === "week" ? 7 : 1)); render(); };
  $("prev").onclick = () => step(-1);
  $("next").onclick = () => step(1);
  $("today").onclick = () => { cursor = dayKey(Date.now()); render(); };
  render();
  // forget() drops the steps to undo, when what is painted has been replaced.
  return { render, show: key => { cursor = key; render(); }, forget: () => { before.length = 0; erasing = false; render(); } };
}
