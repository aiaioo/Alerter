// Time spent on the content of goals. The extension keeps which address was in front, and for how long;
// these functions work out which of a goal's web resources each stretch of time belongs to.

const hostOf = host => host.replace(/^(www|m)\./, "").replace(/^youtu\.be$/, "youtube.com");

// What a YouTube address points at: a video ("v") or a playlist ("list"), else null.
function youtubeTarget(url) {
  if (hostOf(url.hostname) !== "youtube.com") return null;
  const video = url.searchParams.get("v") || (url.hostname === "youtu.be" ? url.pathname.slice(1).split("/")[0] : "") || url.pathname.match(/^\/shorts\/([^/]+)/)?.[1];
  if (video) return `v:${video}`;
  const list = url.searchParams.get("list");
  return list ? `list:${list}` : null;
}

// How well a page the browser had in front belongs to a web resource: 0 if it doesn't, else higher for a more
// specific resource (a video over a website), so that the time is credited to the one that fits best.
function belongs(resource, page) {
  let r, p;
  try { r = new URL(resource); p = new URL(page); } catch { return 0; }
  const [wanted, got] = [youtubeTarget(r), youtubeTarget(p)];
  if (wanted) {
    if (wanted === got) return 1000;
    // A video watched from within the playlist that is the resource.
    return wanted.startsWith("list:") && p.searchParams.get("list") === wanted.slice(5) ? 900 : 0;
  }
  if (hostOf(r.hostname) !== hostOf(p.hostname)) return 0;
  const base = r.pathname.replace(/\/$/, "");
  if (base && p.pathname !== base && p.pathname !== `${base}/` && !p.pathname.startsWith(`${base}/`)) return 0;
  const wantedQuery = [...r.searchParams];
  if (wantedQuery.some(([key, value]) => p.searchParams.get(key) !== value)) return 0;
  return 1 + base.length + 50 * wantedQuery.length;
}

// Milliseconds added to each resource by spans of { url, start, end }. A span goes to the resource that fits best.
function addTime(totals, resources, spans) {
  const next = { ...totals };
  for (const { url, start, end } of spans) {
    let best = null, score = 0;
    for (const resource of resources) {
      const s = belongs(resource, url);
      if (s > score) { best = resource; score = s; }
    }
    if (best && end > start) next[best] = (next[best] || 0) + (end - start);
  }
  return next;
}

// "1h 05m", "12m", "under a minute".
function spent(ms) {
  const minutes = Math.round(ms / 60000);
  if (minutes < 1) return "under a minute";
  return minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`;
}

// A goal's resources, the one with the most time first; those with no time are left out.
const byTime = (goal, totals) => (goal.videos || []).filter(url => (totals[url] || 0) > 0).sort((a, b) => totals[b] - totals[a]);

// Milliseconds on each goal's web resources by local day, from spans { url, start, end }: { "2026-12-18": { goalId: ms } }.
// A span goes to the goal whose resource fits it best, and is split at midnight. The Goal Shepherd counts a day of it as
// progress (withContentTime in routine-core.js), which the total in "content-time" cannot say, having no days.
function goalDays(goals, spans) {
  const out = {};
  const two = n => String(n).padStart(2, "0");
  for (const { url, start, end } of spans) {
    if (!(end > start)) continue;
    let best = null, score = 0;
    for (const goal of goals) for (const resource of goal.videos || []) {
      const s = belongs(resource, url);
      if (s > score) { best = goal.id; score = s; }
    }
    if (!best) continue;
    for (let at = start; at < end;) {
      const d = new Date(at);
      const stop = Math.min(end, new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime());
      const day = `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
      out[day] = { ...out[day], [best]: (out[day]?.[best] || 0) + stop - at };
      at = stop;
    }
  }
  return out;
}

// The latest 120 days of a { day: { goalId: ms } }.
const lastDays = days => Object.fromEntries(Object.keys(days).sort().slice(-120).map(day => [day, days[day]]));

// Adds days of goal time to the saved ones ("content-days": { days, terminal }), keeping the latest 120 days. "terminal" is
// the time in terminals, which the site holds in full and so is worked out afresh each time, not added to.
function mergeGoalDays(saved, added) {
  const days = { ...(saved?.days || {}) };
  for (const [day, per] of Object.entries(added)) {
    days[day] = { ...days[day] };
    for (const [id, ms] of Object.entries(per)) days[day][id] = (days[day][id] || 0) + ms;
  }
  return { ...saved, days: lastDays(days) };
}

if (typeof module !== "undefined") module.exports = { belongs, addTime, spent, byTime, goalDays, mergeGoalDays, lastDays };
