// The week's time slots for goals. A goal is { id, name, met, slots } and a slot
// { day, start, end }: day 0 is Sunday, times are minutes after midnight. Slots of
// two active goals (neither met nor inactive) overlap only if one goal is under
// the other as a sub-goal, directly or not. No page access, so test_goals.js can run it.

const STEP = 15;
const snap = minutes => Math.max(0, Math.min(1440, Math.round(minutes / STEP) * STEP));
const clashes = (a, b) => a.day === b.day && a.start < b.end && b.start < a.end;

const isActive = goal => !goal.met && !goal.inactive;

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

// A met or inactive goal made active keeps only the hours nobody else has since taken.
function reopened(goals, goal) {
  if (isActive(goal)) return goal;
  const used = blocking(goals, goal.id).filter(other => other.goal.id !== goal.id);
  return { ...goal, met: false, inactive: false, slots: goal.slots.flatMap(slot => without(slot, used)) };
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

// A typed address with "https://" added if it was left out.
const webAddress = text => (text.includes("://") ? text.trim() : `https://${text.trim()}`);

// What a link allows, in words, or "" if it can't be a learning resource. On
// YouTube that takes a video or playlist; elsewhere any website, page or PDF.
// The extension reads links the same way (videoKeys and pageOf in rules.js).
function resourceLabel(link) {
  let url;
  try { url = new URL(link); } catch { return ""; }
  // A single word is more likely a slip than a website.
  if (!/^https?:$/.test(url.protocol) || !url.hostname.includes(".")) return "";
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
  const names = [id.test(video || "") && `video ${video}`,
    id.test(playlist || "") && !playlist.startsWith("RD") && `playlist ${playlist}`].filter(Boolean);
  const text = names.join(" and ");
  return text && text[0].toUpperCase() + text.slice(1);
}

if (typeof module !== "undefined") module.exports = { webAddress, resourceLabel, snap, clashes, taken, gapAround, drawn, join, reopened, subgoalChoices, under, blocking, detach, beside };
