// The week's time slots for goals. A goal is { id, name, met, slots } and a slot
// { day, start, end }: day 0 is Sunday, times are minutes after midnight. Slots of
// two active goals (neither met nor inactive) overlap only if one goal is under
// the other as a sub-goal, directly or not. No page access, so test_goals.js can run it.

// The kinds of goal, which only the website's Goals page needs to know (so that they can change
// without the browser extension, which keeps no copy of this file, needing an update).
const GOAL_TYPES = ["Work", "Personal", "Keeping-in-touch", "Habit-forming", "Study"];
// Goals saved under the earlier types are shown as the nearest of these. What is saved is left as it is.
const RENAMED = Object.fromEntries(Object.entries({
  Work: ["Building", "Build", "Creating", "Filing", "Contributing", "Help", "Collaborating", "Social Cause"],
  Study: ["Research", "Exploring", "Exploration"],
  Personal: ["Relaxing", "Relax", "Relaxation", "Socializing"],
  "Habit-forming": ["Health"],
}).flatMap(([now, old]) => old.map(type => [type, now])));
const typeOf = goal => GOAL_TYPES.includes(RENAMED[goal.type] || goal.type) ? RENAMED[goal.type] || goal.type : "Work";

const STEP = 15;
const snap = minutes => Math.max(0, Math.min(1440, Math.round(minutes / STEP) * STEP));
const clashes = (a, b) => a.day === b.day && a.start < b.end && b.start < a.end;

const isActive = goal => !goal.met && !goal.inactive;
// Its content is let through today: it is active and has hours planned today.
const viewableToday = goal => isActive(goal) && !!goal.slots?.some(slot => slot.day === new Date().getDay());

// Every slot in use, with its goal. A met or inactive goal gives its hours back.
const taken = goals => goals.filter(isActive).flatMap(goal => goal.slots.map(slot => ({ ...slot, goal, slot })));

// Whether one goal is under another.
function under(goals, id, top) {
  const below = new Set([top]);
  for (const next of below) for (const sub of goals.find(g => g.id === next)?.subgoals || []) below.add(sub);
  return id !== top && below.has(id);
}
const related = (goals, a, b) => under(goals, a, b) || under(goals, b, a);

// The slots that a goal's hours must keep clear of: its own and unrelated goals'.
const blocking = (goals, id) => taken(goals).filter(s => !related(goals, id, s.goal.id));

// One day's slots, each with a lane and the number of lanes, so that those which
// overlap sit side by side.
function beside(slots) {
  const placed = [];
  let cluster = [], ends = [], until = 0;
  const close = () => { cluster.forEach(c => c.of = ends.length); cluster = []; ends = []; };
  for (const item of [...slots].sort((a, b) => a.start - b.start || b.end - a.end)) {
    if (item.start >= until) close();
    let lane = ends.findIndex(end => end <= item.start);
    if (lane < 0) lane = ends.length;
    ends[lane] = item.end;
    until = Math.max(until, item.end);
    const entry = { item, lane };
    cluster.push(entry);
    placed.push(entry);
  }
  close();
  return placed;
}

// The free stretch of a day around a time, or null if that time is in use.
function gapAround(used, day, at) {
  let from = 0, to = 1440;
  for (const s of used.filter(s => s.day === day)) {
    if (s.end <= at) from = Math.max(from, s.end);
    else if (s.start > at) to = Math.min(to, s.start);
    else return null;
  }
  return { from, to };
}

// The slot made by dragging from one time to another: it stops where the next
// one begins. Null if the drag began on a slot in use.
function drawn(used, day, anchor, at) {
  const first = Math.max(0, Math.min(1440 - STEP, Math.floor(anchor / STEP) * STEP));
  const gap = gapAround(used, day, first);
  if (!gap) return null;
  const start = Math.max(gap.from, Math.min(first, snap(at)));
  const end = Math.min(gap.to, Math.max(first + STEP, snap(at)));
  return { day, start, end };
}

// Adds a slot to a goal's own, joining it to any it touches.
function join(slots, slot) {
  const touching = slots.filter(s => s.day === slot.day && s.start <= slot.end && slot.start <= s.end);
  const all = [slot, ...touching];
  const joined = { day: slot.day, start: Math.min(...all.map(s => s.start)), end: Math.max(...all.map(s => s.end)) };
  return [...slots.filter(s => !touching.includes(s)), joined].sort((a, b) => a.day - b.day || a.start - b.start);
}

// What is left of a slot once the times in use are cut out of it.
const without = (slot, used) => used.filter(other => clashes(slot, other)).reduce((parts, other) =>
  parts.flatMap(part => [{ ...part, end: Math.min(part.end, other.start) }, { ...part, start: Math.max(part.start, other.end) }]
    .filter(piece => piece.start < piece.end)), [slot]);

// Paint mode works in cells of an eighth of a day: 0 is midnight to 03:00.
const CELL = 180;
const cellOf = minutes => Math.max(0, Math.min(1440 / CELL - 1, Math.floor(minutes / CELL)));
const cellSlot = (day, cell) => ({ day, start: cell * CELL, end: (cell + 1) * CELL });

// Cuts a cell out of the hours of every active goal that "keep" does not exempt.
const cleared = (goals, target, keep) => goals.map(g => isActive(g) && !keep(g)
  ? { ...g, slots: g.slots.flatMap(s => without(s, [target])) } : g);

// Paints a cell with a goal: it takes the cell from unrelated goals, then joins
// the goal's own hours, so that touching cells merge.
function paint(goals, id, day, cell) {
  const target = cellSlot(day, cell);
  const next = cleared(goals, target, g => g.id === id || related(goals, id, g.id));
  const goal = reopened(next, next.find(g => g.id === id));
  return next.map(g => g.id === id ? { ...goal, slots: join(goal.slots, target) } : g);
}

// Erases a cell: every active goal gives up its hours there.
const erase = (goals, day, cell) => cleared(goals, cellSlot(day, cell), () => false);

// A met or inactive goal made active keeps only the hours nobody else has since taken.
function reopened(goals, goal) {
  if (isActive(goal)) return goal;
  const used = blocking(goals, goal.id).filter(other => other.goal.id !== goal.id);
  return { ...goal, met: false, metOn: null, inactive: false, slots: goal.slots.flatMap(slot => without(slot, used)) };
}

// The goals that may be marked as a goal's subgoals: any but itself and those it
// already comes under, directly or not, so that no goal ends up under itself.
function subgoalChoices(goals, goal) {
  const above = new Set([goal.id]);
  // A set's loop also visits what is added during it.
  for (const id of above) for (const g of goals) if (g.subgoals?.includes(id)) above.add(g.id);
  return goals.filter(g => !above.has(g.id));
}

// Takes a sub-goal from a goal. Where that leaves the sub-goal, or one under it,
// no longer related to goals it shares hours with, it keeps only the other hours.
function detach(goals, id, subId) {
  const next = goals.map(g => g.id === id ? { ...g, subgoals: (g.subgoals || []).filter(v => v !== subId) } : g);
  const moved = new Set(next.filter(g => g.id === subId || under(next, g.id, subId)).map(g => g.id));
  return next.map(goal => {
    if (!moved.has(goal.id) || !isActive(goal)) return goal;
    const used = blocking(next, goal.id).filter(other => !moved.has(other.goal.id));
    return { ...goal, slots: goal.slots.flatMap(slot => without(slot, used)) };
  });
}

// Whether the time to finish a goal by has passed. With no time, the whole day
// counts. "now" is a Date.
const isLate = (goal, now) => !goal.met && !!goal.due && new Date(`${goal.due}T${goal.dueTime || "23:59"}:59`) < now;

// A goal's estimate, time to finish by and buffer, in words, or "" if it has none.
// The buffer is the days before then that are kept for fixing and checking; once the
// deadline has passed, or the goal is met, there is no work left to plan around it.
function finishText(goal, now) {
  const dayOf = date => date.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
  const day = goal.due && dayOf(new Date(`${goal.due}T00:00`));
  const late = isLate(goal, now), over = late || goal.met;
  let buffer = !over && goal.buffer && `${goal.buffer} day${goal.buffer === 1 ? "" : "s"} of buffer`;
  if (buffer && goal.due) {
    const ready = new Date(`${goal.due}T00:00`);
    ready.setDate(ready.getDate() - goal.buffer);
    buffer += `, so finish the work by ${dayOf(ready)}`;
  }
  return [goal.estimate && `Estimated ${goal.estimate} h`,
    day && `${late ? "Deadline passed:" : goal.met ? "Due" : "Finish by"} ${day}${goal.dueTime ? ` ${goal.dueTime}` : ""}`, buffer].filter(Boolean).join(" · ");
}

// A date as "2026-12-09", and the day that is some days from one.
const dayKey = date => [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(n => String(n).padStart(2, "0")).join("-");
const shiftDay = (day, by) => new Date(Date.parse(day) + by * 86400000).toISOString().slice(0, 10);

// Records when a goal is active: "activity" lists periods { from, to }, both days
// included, and one still running has no "to". Returns the goal itself if
// nothing needs recording.
function track(goal, today) {
  const periods = goal.activity || [];
  const last = periods[periods.length - 1];
  const running = !!last && !last.to;
  if (isActive(goal) === running) return goal;
  if (running) return { ...goal, activity: [...periods.slice(0, -1), { ...last, to: today }] };
  // Made active again with no day missed, the last period just carries on.
  const carryOn = !!last && last.to >= shiftDay(today, -1);
  return { ...goal, activity: carryOn ? [...periods.slice(0, -1), { from: last.from }] : [...periods, { from: today }] };
}

const daysActive = (goal, today) => (goal.activity || []).reduce((sum, p) =>
  sum + (Date.parse(p.to || today) - Date.parse(p.from)) / 86400000 + 1, 0);

// The goal with its work websites moved into its learning resources, which hold videos, channels,
// playlists, creators' pages, websites and PDFs. The same goal if it has none.
function mergeWork(goal) {
  if (!("work" in goal)) return goal;
  const { work, ...rest } = goal;
  const links = [...new Set([...(goal.videos || []), ...(Array.isArray(work) ? work : [])])];
  return links.length ? { ...rest, videos: links } : rest;
}

// When a goal's state changes: its states are "inactive", "active" and "completed", and a goal that is
// made, or deleted, has none before, or after ("deleted"). The changes are kept as events
//   { id, name, from, to, at (an ISO time, UTC), offset (minutes the user's clock is behind UTC) }
// so that they can be analysed later, such as how long goals stay inactive before they are activated.
const goalState = goal => goal.met ? "completed" : goal.inactive ? "inactive" : "active";

// The events between two lists of goals, as at "now". Each list is of { id, name, met, inactive }.
function stateChanges(before, after, now = new Date()) {
  const at = now.toISOString(), offset = now.getTimezoneOffset();
  const was = new Map(before.map(g => [g.id, g]));
  const events = after.flatMap(g => {
    const from = was.has(g.id) ? goalState(was.get(g.id)) : null, to = goalState(g);
    return from === to ? [] : [{ id: g.id, name: g.name, from, to, at, offset }];
  });
  for (const g of before) if (!after.some(a => a.id === g.id)) events.push({ id: g.id, name: g.name, from: goalState(g), to: "deleted", at, offset });
  return events;
}

// A typed address with "https://" added if it was left out.
// A folder on the user's computer, known by its name alone, is kept as an address at folder.invalid (a name
// no site can have), so that it is a web resource like any other. It is typed as "folder:Name", and
// terminal/install.sh sends the same address, escaping the same characters.
const FOLDER_HOST = "folder.invalid";
const folderAddress = name => `https://${FOLDER_HOST}/${name.replace(/%/g, "%25").replace(/ /g, "%20").replace(/\?/g, "%3F").replace(/#/g, "%23").replace(/@/g, "%40")}`;
// The folder's name, or "" if the address isn't a folder's.
function folderName(link) {
  try {
    const url = new URL(link);
    return url.hostname === FOLDER_HOST ? decodeURIComponent(url.pathname.slice(1)) : "";
  } catch { return ""; }
}

const webAddress = text => {
  const folder = text.trim().match(/^folder:\s*([^/]+?)\/*$/i)?.[1];
  return folder ? folderAddress(folder) : text.includes("://") ? text.trim() : `https://${text.trim()}`;
};

// What a link allows, in words, or "" if it can't be a learning resource. On
// YouTube that takes a video, playlist or channel (a creator's page); elsewhere any website, page or PDF.
// The extension reads links the same way (videoKeys and pageOf in rules.js).
function resourceLabel(link) {
  let url;
  try { url = new URL(link); } catch { return ""; }
  // A single word is more likely a slip than a website.
  if (!/^https?:$/.test(url.protocol) || !url.hostname.includes(".")) return "";
  if (folderName(link)) return `Folder ${folderName(link)}`;
  const plain = url.hostname.replace(/^www\./, "");
  const host = plain.replace(/^m\./, "");
  if (host !== "youtube.com" && host !== "youtu.be") {
    let path = url.pathname.replace(/\/$/, "");
    try { path = decodeURIComponent(path); } catch {}
    if (/\.pdf$/i.test(path)) return `PDF ${path.split("/").pop()} on ${plain}`;
    return path || url.search ? `${plain}${path}${url.search}` : `All of ${plain}`;
  }
  const video = host === "youtu.be" ? url.pathname.slice(1)
    : url.pathname === "/watch" ? url.searchParams.get("v") : url.pathname.match(/^\/shorts\/([^/]+)/)?.[1];
  const playlist = url.searchParams.get("list");
  const id = /^[\w-]+$/;
  let channel = host === "youtube.com" && url.pathname.match(/^\/(@[^/]+|channel\/[\w-]+|c\/[^/]+|user\/[^/]+)(?:\/|$)/)?.[1];
  try { channel = channel && decodeURIComponent(channel); } catch {}
  const names = [id.test(video || "") && `video ${video}`,
    id.test(playlist || "") && !playlist.startsWith("RD") && `playlist ${playlist}`,
    channel && `channel ${channel.replace(/^(channel|c|user)\//, "")}`].filter(Boolean);
  const text = names.join(" and ");
  return text && text[0].toUpperCase() + text.slice(1);
}

if (typeof module !== "undefined") module.exports = { without, viewableToday, CELL, cellOf, cellSlot, paint, erase, GOAL_TYPES, typeOf, webAddress, goalState, stateChanges, mergeWork, resourceLabel, snap, clashes, taken, gapAround, drawn, join, reopened, subgoalChoices, under, blocking, detach, beside, isLate, finishText, dayKey, track, daysActive };
