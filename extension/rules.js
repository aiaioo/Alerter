// Shared logic: settings, schedule and the daily Shorts count.
const DEFAULTS = { enabled: true, allowAutoplay: true, dailyLimit: 10, longLimit: null, windows: [], topics: [], sites: [], keptSites: [] };

// A window is {days: [0-6, Sunday = 0], start: "HH:MM", end: "HH:MM"}.
// end <= start means it runs past midnight. Returns the Date the active
// window ends, or null if none is active. No windows means always active.
function activeUntil(windows, now = new Date()) {
  if (!windows.length) return at(now, 1, "00:00");
  let until = null;
  for (const w of windows) {
    for (const offset of [-1, 0]) {
      const start = at(now, offset, w.start);
      const end = at(now, offset + (w.end <= w.start ? 1 : 0), w.end);
      if (w.days.includes(start.getDay()) && now >= start && now < end && (!until || end > until)) {
        until = end;
      }
    }
  }
  return until;
}

// Whether a Short may be played. Returns null if so, otherwise why not and when
// that lifts. During restricted hours no Shorts are allowed; outside them (or
// all day, if no hours are set) the daily budget applies.
function shortsBlock(state, seen, id, now = new Date()) {
  if (!state.enabled) return null;
  const until = state.windows.length ? activeUntil(state.windows, now) : null;
  if (until) return { reason: "hours", until };
  if (seen.includes(id) || seen.length < state.dailyLimit) return null;
  return { reason: "budget", until: at(now, 1, "00:00") };
}

// Long (regular, non-Short) videos have their own daily budget, which applies
// at any hour while restrictions are on.
function longBlock(state, seen, id, now = new Date()) {
  if (!state.enabled || state.longLimit === null || seen.includes(id) || seen.length < state.longLimit) return null;
  return { reason: "long", until: at(now, 1, "00:00") };
}

// "3 watched, 7 left" for today. A null limit means there is no budget.
function tally(watched, limit) {
  return `${watched} watched, ${limit === null ? "no limit" : `${Math.max(0, limit - watched)} left`}`;
}

// Autoplay is always off during restricted hours. At other times it is off only
// if the user has disallowed it.
function autoplayOff(state, now = new Date()) {
  if (!state.enabled) return false;
  return !state.allowAutoplay || (state.windows.length > 0 && !!activeUntil(state.windows, now));
}

function at(now, dayOffset, hhmm) {
  const [h, m] = hhmm.split(":").map(Number);
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + dayOffset, h, m);
}

// "https://www.Reddit.com/r/x" -> "reddit.com". Returns "" for anything that
// isn't a website, and for sites that must stay reachable or are handled separately.
function cleanDomain(text) {
  if (typeof text !== "string") return "";
  let host;
  try {
    host = new URL(text.includes("://") ? text : `https://${text.trim()}`).hostname;
  } catch {
    return "";
  }
  host = host.replace(/^www\./, "");
  const exempt = /(^|\.)(youtube\.com|minclutter\.com)$/.test(host);
  return /^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z][a-z0-9-]+$/.test(host) && !exempt ? host : "";
}

const cleanDomains = list => [...new Set((Array.isArray(list) ? list : []).map(cleanDomain).filter(Boolean))];

// The most visited domains among history entries ({url, visitCount}), leaving
// out those the user has already decided about.
function topSites(history, decided, count = 8) {
  const totals = new Map();
  for (const { url, visitCount } of history) {
    const domain = /^https?:/.test(url) ? cleanDomain(url) : "";
    if (domain && !decided.includes(domain)) totals.set(domain, (totals.get(domain) || 0) + (visitCount || 1));
  }
  return [...totals].sort((a, b) => b[1] - a[1]).slice(0, count).map(([domain, visits]) => ({ domain, visits }));
}

// Sites to block right now: only while restrictions are on, inside set hours.
function blockedSites(state, now = new Date()) {
  const inHours = state.windows.length > 0 && !!activeUntil(state.windows, now);
  return state.enabled && inHours ? cleanDomains(state.sites) : [];
}

// One redirect rule per site, so the blocked page can name it.
function blockingRules(state, now = new Date()) {
  return blockedSites(state, now).map((site, i) => {
    const until = activeUntil(state.windows, now).getTime();
    return {
      id: i + 1,
      action: { type: "redirect", redirect: { extensionPath: `/blocked.html?reason=site&site=${site}&until=${until}` } },
      condition: { requestDomains: [site], resourceTypes: ["main_frame"] },
    };
  });
}

// The blocked page to show instead of this address, or null if it is allowed.
function blockedPath(url, state, now = new Date()) {
  if (!/^https?:/.test(url)) return null;
  const host = new URL(url).hostname;
  const rule = blockingRules(state, now).find(r => {
    const [site] = r.condition.requestDomains;
    return host === site || host.endsWith(`.${site}`);
  });
  return rule ? rule.action.redirect.extensionPath : null;
}

function cleanSettings(s) {
  const time = /^([01]\d|2[0-3]):[0-5]\d$/;
  const limit = Math.floor(Number(s && s.dailyLimit));
  const long = s && s.longLimit;
  return {
    // null means long videos are not limited.
    longLimit: typeof long === "number" && long >= 0 ? Math.floor(long) : null,
    dailyLimit: limit >= 0 ? limit : DEFAULTS.dailyLimit,
    windows: (Array.isArray(s && s.windows) ? s.windows : [])
      .filter(w => w && Array.isArray(w.days) && time.test(w.start) && time.test(w.end))
      .map(w => ({ days: w.days.filter(d => [0, 1, 2, 3, 4, 5, 6].includes(d)), start: w.start, end: w.end })),
    topics: (Array.isArray(s && s.topics) ? s.topics : [])
      .filter(t => t && typeof t.name === "string" && Array.isArray(t.phrases))
      .map(t => ({ name: t.name.trim(), phrases: t.phrases.filter(p => typeof p === "string" && words(p)).map(p => p.trim()) }))
      .filter(t => t.name || t.phrases.length),
    sites: cleanDomains(s && s.sites),
    keptSites: cleanDomains(s && s.keptSites),
  };
}

// Lower-cased words separated by single spaces, so punctuation doesn't matter.
function words(text) {
  return (text.toLowerCase().match(/[\p{L}\p{M}\p{N}+#]+/gu) || []).join(" ");
}

// Reduces an English word to a rough root, so plurals and related forms match:
// transformers -> transform, programming -> program, intelligent -> intellig.
// The root need not be a real word, as titles and keyphrases are both reduced.
function stem(word) {
  if (!/^[a-z]+$/.test(word) || word.length < 3) return word;
  let w = word;
  if (w.length > 4 && w.endsWith("ies")) w = w.slice(0, -3) + "y";
  else if (/(ch|sh|x|ss)es$/.test(w)) w = w.slice(0, -2);
  else if (!/(ss|us|is)$/.test(w)) w = w.replace(/s$/, "");
  const suffix = w.match(/^(?:([a-z]{3,}?)(?:ization|ation|ing|ed|er)|([a-z]{4,}?)(?:ence|ency|ent|ance|ant|ion|or|al))$/);
  if (suffix) w = (suffix[1] || suffix[2]).replace(/([bdgmnprt])\1$/, "$1");
  return w.length > 3 ? w.replace(/e$/, "") : w;
}

const stems = text => words(text).split(" ").map(stem).join(" ");

// True if the title mentions any topic name or keyphrase as whole words
// ("AI" does not match "rain"). With no topics, everything is allowed.
function onTopic(title, topics) {
  const phrases = topics.flatMap(t => [t.name, ...t.phrases]).map(stems).filter(Boolean);
  const haystack = ` ${stems(title)} `;
  return !phrases.length || phrases.some(p => haystack.includes(` ${p} `));
}

if (typeof module !== "undefined") module.exports = { blockedPath, blockingRules, cleanDomain, topSites, blockedSites, autoplayOff, tally, longBlock, shortsBlock, activeUntil, cleanSettings, onTopic, words };
