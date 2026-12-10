// Which tab was in front, and for how long: the address, and when its time in front began and ended.
// Nothing else about a page is kept (no title, no content), and tabs in private windows are skipped.
// The log stays in the extension on this device; the site's Plan page can ask the extension for a
// day's spans (bridge.js) to help work out which goal each stretch of time went to. No browser access
// here, so test.js can run it under Node; background.js feeds it the tab that is in front.

const TAB_STATE = "tabNow"; // { url, start, seen } while a tab is in front (times in ms)
const TAB_LOG = "tabLog"; // [{ url, start, end }], oldest first
const TAB_MIN_MS = 3000; // a tab in front for less than this is only passing through
const TAB_JOIN_MS = 15000; // a span that begins this soon after one of the same address continues it
const TAB_KEEP_MS = 35 * 86400000;
const TAB_MAX_SPANS = 15000;
const TAB_STALE_MS = 150000; // a tab last seen longer ago than this was closed with the browser

// The address as it is kept: web pages only, without the part after "#".
function trackable(url) {
  if (!/^https?:\/\//i.test(url || "")) return null;
  const at = url.indexOf("#");
  return (at < 0 ? url : url.slice(0, at)).slice(0, 2000);
}

// The log with a span added: dropped if too short, and joined to the last if it is the same
// address and follows it closely.
function addSpan(log, { url, start }, end) {
  if (end - start < TAB_MIN_MS) return log;
  const last = log[log.length - 1];
  if (last && last.url === url && start - last.end <= TAB_JOIN_MS) return [...log.slice(0, -1), { url, start: last.start, end }];
  return [...log, { url, start, end }];
}

// The log without what is too old, or beyond the most that are kept.
const prune = (log, now) => log.filter(s => s.end >= now - TAB_KEEP_MS).slice(-TAB_MAX_SPANS);

// The state { current, log } when the tab in front is now "url" (or none: null). The tab that was
// in front has its span ended. The same tab, still in front, changes nothing but when it was last seen.
function trackTo({ current, log }, url, now) {
  const next = trackable(url);
  if (current && current.url === next && now - current.seen <= TAB_STALE_MS) return { current: { ...current, seen: now }, log };
  // A tab left while in front ends now; one last seen long ago ended when it was last seen.
  const ended = current ? addSpan(log, current, now - current.seen > TAB_STALE_MS ? current.seen : now) : log;
  return { current: next ? { url: next, start: now, seen: now } : null, log: prune(ended, now) };
}

// A tab that was in front when the browser or the extension stopped: if it was last seen long ago,
// its span ends when last seen, and none is in front now.
function recover(state, now) {
  const { current, log } = state;
  if (!current || now - current.seen <= TAB_STALE_MS) return state;
  return { current: null, log: prune(addSpan(log, current, current.seen), now) };
}

// The spans (clipped) that overlap [from, to), with the one in front now included up to "now".
function spansBetween({ current, log }, from, to, now) {
  const all = current ? [...log, { url: current.url, start: current.start, end: now }] : log;
  return all.filter(s => s.end > from && s.start < to).map(s => ({ url: s.url, start: Math.max(s.start, from), end: Math.min(s.end, to) }));
}

if (typeof module !== "undefined") module.exports = { TAB_MIN_MS, TAB_JOIN_MS, TAB_STALE_MS, trackable, addSpan, prune, trackTo, recover, spansBetween };
