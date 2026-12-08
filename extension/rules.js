// Shared logic: settings, schedule and the daily Shorts count.
const DEFAULTS = { enabled: true, allowAutoplay: true, dailyLimit: 10, longLimit: null, groups: null,
  // Goals' hours, copied from the Goals page, and each goal's own topics and sites.
  goalHours: [], goalLimits: {},
  // Used before restrictions were grouped; read once to build the first group.
  windows: [], topics: [], sites: [] };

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

// Each group has its own hours, allowed topics and restricted sites.
function groupsOf(state) {
  return Array.isArray(state.groups)
    ? state.groups
    : [{ name: "Group 1", windows: state.windows || [], topics: state.topics || [], sites: state.sites || [] }];
}

// Goals that have restrictions work as extra groups during their own hours. One
// with no hours or no restrictions has no effect.
function goalGroups(state) {
  return (state.goalHours || []).map(goal => ({ topics: [], sites: [], ...state.goalLimits?.[goal.id], windows: goal.windows }))
    .filter(g => g.windows.length && (g.topics.length || g.sites.length));
}

const allGroups = state => [...groupsOf(state), ...goalGroups(state)];

// The Goals page's goals ({id, name, met, slots in minutes}) as unmet goals
// with time windows.
function goalWindows(goals) {
  const clock = m => `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
  return list(goals).filter(g => g && typeof g.id === "string" && !g.met).map(g => ({
    id: g.id,
    windows: list(g.slots).map(s => ({ days: [s.day], start: clock(s.start), end: clock(s.end) })),
  }));
}

const inItsHours = (group, now) => (group.windows.length ? activeUntil(group.windows, now) : null);

// When the restricted hours in progress end, across all groups, or null.
function hoursUntil(state, now = new Date()) {
  const ends = allGroups(state).map(g => inItsHours(g, now)).filter(Boolean);
  return ends.length ? new Date(Math.max(...ends)) : null;
}

// Shorts shelves are hidden during restricted hours, or always if none are set.
function shelvesHidden(state, now = new Date()) {
  return state.enabled && (!!hoursUntil(state, now) || groupsOf(state).every(g => !g.windows.length));
}

// Allowed topics in force, as separate lists: one from the groups (those in their
// hours, and those with none) and one from the goal whose hours these are.
function activeTopics(state, now = new Date()) {
  if (!state.enabled) return [];
  const from = groups => groups.filter(g => !g.windows.length || inItsHours(g, now)).flatMap(g => g.topics);
  return [from(groupsOf(state)), from(goalGroups(state))].filter(topics => topics.length);
}

// A video is shown only if every list in force allows it.
const allowed = (title, lists) => lists.every(topics => onTopic(title, topics));

// Whether a Short may be played. Returns null if so, otherwise why not and when
// that lifts. During restricted hours no Shorts are allowed; outside them (or
// all day, if no hours are set) the daily budget applies.
function shortsBlock(state, seen, id, now = new Date()) {
  if (!state.enabled) return null;
  const until = hoursUntil(state, now);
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
  return !state.allowAutoplay || !!hoursUntil(state, now);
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
// out invalid ones. The settings page filters them for each group.
function topSites(history, count = 30) {
  const totals = new Map();
  for (const { url, visitCount } of history) {
    const domain = /^https?:/.test(url) ? cleanDomain(url) : "";
    if (domain) totals.set(domain, (totals.get(domain) || 0) + (visitCount || 1));
  }
  return [...totals].sort((a, b) => b[1] - a[1]).slice(0, count).map(([domain, visits]) => ({ domain, visits }));
}

// Sites to block right now: those of every group that is in its hours.
function blockedSites(state, now = new Date()) {
  if (!state.enabled) return [];
  return cleanDomains(allGroups(state).filter(g => inItsHours(g, now)).flatMap(g => g.sites));
}

// One redirect rule per site, so the blocked page can name it. With the
// extension's base address, the page is also told what was blocked (after "#").
function blockingRules(state, now = new Date(), base = "") {
  return blockedSites(state, now).map((site, i) => {
    const groups = allGroups(state).filter(g => cleanDomains(g.sites).includes(site));
    const until = hoursUntil({ groups }, now).getTime();
    const path = `/blocked.html?reason=site&site=${site}&until=${until}`;
    return {
      id: i + 1,
      action: { type: "redirect", redirect: base ? { regexSubstitution: `${base}${path.slice(1)}#\\0` } : { extensionPath: path } },
      condition: { requestDomains: [site], resourceTypes: ["main_frame"], ...(base && { regexFilter: "^https?://.*" }) },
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
  return rule ? `${rule.action.redirect.extensionPath}#${url}` : null;
}

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const list = value => (Array.isArray(value) ? value : []);

function cleanGroup(g) {
  return {
    name: (typeof g?.name === "string" && g.name.trim()) || "Group",
    windows: list(g?.windows)
      .filter(w => w && Array.isArray(w.days) && TIME.test(w.start) && TIME.test(w.end))
      .map(w => ({ days: w.days.filter(d => [0, 1, 2, 3, 4, 5, 6].includes(d)), start: w.start, end: w.end })),
    topics: list(g?.topics)
      .filter(t => t && typeof t.name === "string" && Array.isArray(t.phrases))
      .map(t => ({ name: t.name.trim(), phrases: t.phrases.filter(p => typeof p === "string" && words(p)).map(p => p.trim()) }))
      .filter(t => t.name || t.phrases.length),
    sites: cleanDomains(g?.sites),
    // Suggestions answered "No thanks" for this group.
    keptSites: cleanDomains(g?.keptSites),
  };
}

// Adds pages ({url, title}) to the read or watch later queue, newest first. Only
// web addresses are kept, and a page already queued keeps its original date.
function addToQueue(queue, pages, now = Date.now()) {
  const seen = new Set(queue.map(item => item.url));
  const added = [];
  for (const { url, title } of pages) {
    if (!/^https?:\/\//.test(url) || seen.has(url)) continue;
    seen.add(url);
    added.push({ url, title: title || url, added: now });
  }
  return [...added, ...queue].sort((a, b) => b.added - a.added);
}

// The preview image and title a page declares for itself. The image is "" if it
// has none (or only an insecure one).
function pagePreview(html, url) {
  const decode = text => text.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#0?39;|&#x27;/g, "'").trim();
  let image = "";
  for (const [tag] of html.matchAll(/<meta\b[^>]*>/gi)) {
    if (!/\b(property|name)\s*=\s*["'](og:image|twitter:image)["']/i.test(tag)) continue;
    const content = tag.match(/\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    if (!content) continue;
    try {
      const found = new URL(decode(content[1] ?? content[2]), url);
      if (found.protocol === "https:") image = found.href;
    } catch {}
    if (image) break;
  }
  return { image, title: decode(html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1] || "") };
}

function cleanSettings(s) {
  const limit = Math.floor(Number(s && s.dailyLimit));
  const long = s && s.longLimit;
  return {
    // null means long videos are not limited.
    longLimit: typeof long === "number" && long >= 0 ? Math.floor(long) : null,
    dailyLimit: limit >= 0 ? limit : DEFAULTS.dailyLimit,
    groups: groupsOf(s || {}).map(cleanGroup),
    // Left out if not given, so that saving without it keeps what is stored.
    ...(s?.goalLimits && { goalLimits: Object.fromEntries(Object.entries(s.goalLimits).map(([id, g]) => {
      const { topics, sites, keptSites } = cleanGroup(g);
      return [id, { topics, sites, keptSites }];
    })) }),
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

if (typeof module !== "undefined") module.exports = { goalWindows, allowed, pagePreview, addToQueue, hoursUntil, shelvesHidden, activeTopics, blockedPath, blockingRules, cleanDomain, topSites, blockedSites, autoplayOff, tally, longBlock, shortsBlock, activeUntil, cleanSettings, onTopic, words };
