// Shared logic: settings, schedule and the daily Shorts count.
const DEFAULTS = { enabled: true, allowAutoplay: true,
  // Whether to copy Google Calendar events: on unless switched off on the account page.
  gcalSync: true, dailyLimit: 10, longLimit: null, groups: null,
  // Goals' hours, copied from the Goals page, and each goal's own topics and sites.
  goalHours: [], goalLimits: {},
  // When each break from restrictions started.
  breaks: [],
  // How many breaks may be taken in a day.
  breaksPerDay: 6,
  // When each interruption was stopped by a blocked page, for the last two years.
  saves: [],
  // Events seen on open Google Calendar pages, by key: {title, date, time, length, seen}.
  gcal: {},
  // Topics ({id, name, phrases}), shared: groups and goals list their ids.
  topicLibrary: [],
  // Used before restrictions were grouped; read once to build the first group.
  windows: [], topics: [], sites: [],
  // While on, only the site's own pages open: { until (ms), hosts }. See morninglock.js.
  morningLock: null };

const BREAK_MINUTES = 5;
const BREAKS_PER_DAY = DEFAULTS.breaksPerDay;
const GOAL_TYPES = ["Work", "Health", "Study", "Research", "Personal", "Building", "Creating", "Filing", "Contributing", "Relaxing", "Socializing", "Exploring"];
// Goals synced under these earlier names keep their type.
const RENAMED = { Build: "Building", Help: "Contributing", Collaborating: "Contributing", "Social Cause": "Contributing", Relax: "Relaxing", Relaxation: "Relaxing", Exploration: "Exploring" };

const MIN_MAX_BREAKS = 16;
const BREAKS_PER_HOUR = 2;

// The most breaks a day may be set to: 2 an hour of the busiest day's work, or 16,
// if that is more. Work is the hours of goals classified as work, overlaps counted once.
function maxBreaks(state) {
  const windows = (state.goalHours || []).filter(g => g.work).flatMap(g => list(g.windows));
  const minutes = Array.from({ length: 7 }, () => new Set());
  for (const w of windows) {
    if (!w || !Array.isArray(w.days) || !TIME.test(w.start) || !TIME.test(w.end)) continue;
    const [sh, sm] = w.start.split(":").map(Number), [eh, em] = w.end.split(":").map(Number);
    const start = sh * 60 + sm;
    const length = ((eh * 60 + em - start) + 1440) % 1440 || 1440;
    for (const day of w.days) for (let m = 0; m < length; m++) minutes[day % 7]?.add(m + start);
  }
  const busiest = Math.max(...minutes.map(set => set.size));
  return Math.max(MIN_MAX_BREAKS, BREAKS_PER_HOUR * Math.ceil(busiest / 60));
}

// A valid number of breaks a day, held to the most allowed; else the default.
const breakLimit = (n, most = MIN_MAX_BREAKS) => Number.isInteger(n) && n >= 0 ? Math.min(n, most) : BREAKS_PER_DAY;

// When the break in progress ends, or null.
function breakUntil(state, now = new Date()) {
  const end = Math.max(0, ...(state.breaks || [])) + BREAK_MINUTES * 60000;
  return end > now.getTime() ? new Date(end) : null;
}

// The breaks with one starting now added, or null if one is running or today's
// are used up.
function startBreak(breaks, now = new Date(), perDay = BREAKS_PER_DAY) {
  const today = breaks.filter(start => new Date(start).toDateString() === now.toDateString());
  return breakUntil({ breaks }, now) || today.length >= perDay ? null : [...breaks, now.getTime()];
}

const SAVE_DAYS = 730;
// A page reloaded or redirected twice in a moment is one interruption.
const SAVE_GAP_MS = 5000;

// When a save happened. Saves from before sources were kept are bare times.
const saveTime = save => (typeof save === "number" ? save : save.time);

// The saves with one at this moment added ({time, reason, site}: why it was
// stopped, and the site's hostname), or null if the last was just now.
function addSave(saves, source = {}, now = Date.now()) {
  if (saves.some(save => Math.abs(now - saveTime(save)) < SAVE_GAP_MS)) return null;
  const { reason = "", site = "" } = source;
  return [...saves, { time: now, reason, site }].filter(save => saveTime(save) > now - SAVE_DAYS * 24 * 60 * 60 * 1000);
}

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const CLOCK = "(\\d{1,2})(?::(\\d{2}))?\\s*([ap]m)?";

// The 24-hour minutes for a clock reading; "meridiem" is "am", "pm" or undefined.
function clockMinutes(hour, minute, meridiem) {
  let h = Number(hour) % 12 + (meridiem === "pm" ? 12 : 0);
  if (!meridiem) h = Number(hour);
  return h * 60 + Number(minute || 0);
}

// An event on a Google Calendar page, from the text it is described by, such as
// "10am to 11:30am, Team standup, Work, No location, December 9, 2026". Gives
// { title, date, time, length } (time "" for an all-day event), or null if the
// title or the day can't be worked out; nothing is guessed. English only. "year"
// stands in for a date that names none.
function parseChip(text, year) {
  const clean = String(text).replace(/\s+/g, " ").trim();
  // An event that crosses midnight, with its parts run together: "11:30pmName27 December 2026 at 11:30pm to 28 December 2026 at 12:30am".
  const D = `(\\d{1,2})\\s+(${MONTHS.join("|")})(?:\\s+(\\d{4}))?`;
  const across = clean.match(new RegExp(`^${CLOCK}\\s*(.+?)\\s*${D}\\s+at\\s+${CLOCK}\\s+to\\s+${D}\\s+at\\s+${CLOCK}$`, "i"));
  if (across && across[3]) {
    const [, h1, m1, mer1, title, d1, mo1, y1, h2, m2, mer2, d2, mo2, y2, h3, m3, mer3] = across;
    const iso = (d, mo, y) => `${y || year}-${String(MONTHS.indexOf(mo.toLowerCase()) + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    const start = clockMinutes(h1, m1, mer1);
    const minutes = (Date.parse(`${iso(d2, mo2, y2 || y1)}T00:00:00Z`) - Date.parse(`${iso(d1, mo1, y1)}T00:00:00Z`)) / 60000 + clockMinutes(h3, m3, mer3) - start;
    return title && minutes > 0 ? { title: title.trim(), date: iso(d1, mo1, y1), time: `${String(Math.floor(start / 60)).padStart(2, "0")}:${String(start % 60).padStart(2, "0")}`, length: minutes } : null;
  }
  // The same kind of event with the range first and the name after it:
  // "22 December 2026 at 11pm to 23 December 2026 at 12am, Name, Organiser, ...".
  const first = clean.match(new RegExp(`^${D}\\s+at\\s+${CLOCK}\\s+to\\s+${D}\\s+at\\s+${CLOCK},\\s*(.+)$`, "i"));
  if (first) {
    const [, d1, mo1, y1, h1, m1, mer1, d2, mo2, y2, h2, m2, mer2, rest] = first;
    const iso = (d, mo, y) => `${y || year}-${String(MONTHS.indexOf(mo.toLowerCase()) + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    const start = clockMinutes(h1, m1, mer1);
    const minutes = (Date.parse(`${iso(d2, mo2, y2 || y1)}T00:00:00Z`) - Date.parse(`${iso(d1, mo1, y1)}T00:00:00Z`)) / 60000 + clockMinutes(h2, m2, mer2) - start;
    const title = rest.split(", ")[0].trim();
    return title && !/^\(?no title\)?$/i.test(title) && minutes > 0 ? { title, date: iso(d1, mo1, y1), time: `${String(Math.floor(start / 60)).padStart(2, "0")}:${String(start % 60).padStart(2, "0")}`, length: minutes } : null;
  }
  const day = clean.match(new RegExp(`(?:\\b(\\d{1,2})\\s+(${MONTHS.join("|")})|\\b(${MONTHS.join("|")})\\s+(\\d{1,2}))(?:,?\\s+(\\d{4}))?`, "i"));
  if (!day) return null;
  const month = MONTHS.indexOf((day[2] || day[3]).toLowerCase()) + 1;
  const date = `${day[5] || year}-${String(month).padStart(2, "0")}-${String(day[1] || day[4]).padStart(2, "0")}`;
  const range = clean.match(new RegExp(`^${CLOCK}\\s*(?:to|–|-)\\s*${CLOCK}(?:,|\\s|$)`, "i"));
  let rest = clean, time = "", length = 60;
  const setTime = r => {
    let end = clockMinutes(r[4], r[5], r[6]);
    let start = clockMinutes(r[1], r[2], r[3] || r[6]);
    // "11 – 1pm" starts in the morning.
    if (!r[3] && start >= end && start >= 12 * 60) start -= 12 * 60;
    if (end <= start) end += 24 * 60;
    time = `${String(Math.floor(start / 60) % 24).padStart(2, "0")}:${String(start % 60).padStart(2, "0")}`;
    length = end - start;
  };
  if (range && (range[3] || range[6])) {
    setTime(range);
    rest = clean.slice(range[0].length).replace(/^[,\s]+/, "");
  } else {
    // Text with no commas, as when the page's pieces are joined with nothing between
    // them: "2:30pmTitle2:30pm to 3:45pm". The times are on the name's ends.
    const [first, ...others] = clean.split(", ");
    const tail = first.match(new RegExp(`${CLOCK}\\s*(?:to|–|-)\\s*${CLOCK}$`, "i"));
    const single = !tail && first.match(/^(\d{1,2}(?::\d{2})?\s*[ap]m)(?=\D)(.+?)\1$/i);
    if (single) {
      const at = clockMinutes(...single[1].match(new RegExp(`^${CLOCK}$`, "i")).slice(1));
      time = `${String(Math.floor(at / 60)).padStart(2, "0")}:${String(at % 60).padStart(2, "0")}`;
      rest = [single[2], ...others].join(", ");
    }
    if (tail && tail.index > 0 && tail[6]) {
      setTime(tail);
      const head = first.slice(0, tail.index).replace(/^\d{1,2}(?::\d{2})?\s*[ap]m(?=\D)/i, "");
      rest = [head, ...others].join(", ");
    }
  }
  // "All day" is Google's note on an event that lasts the day, not part of its name.
  const title = rest.replace(/^all[\s-]?day[\s,:–-]+/i, "").split(", ")[0].replace(/^(.+?)\s*task:\s*\1$/i, "$1").replace(/[\s,(–-]*\ball[\s-]?day\)?[\s,.]*$/i, "").replace(/(?<=[a-z'’.)])All day$/, "").trim();
  // "(No title)" is Google's name for a draft or an empty event, not a real event.
  return title && !/^\(?no title\)?$/i.test(title) && title !== day[0] && !/^\d{1,2}(?::\d{2})?\s*[ap]m\b/i.test(title) && /^\d{4}-/.test(date) ? { title, date, time, length } : null;
}

const VIDEO_HOST = /(^|\.)(meet\.google\.com|zoom\.us|teams\.microsoft\.com|webex\.com)$/;

// What was read from an event's page, tidied and cut down so that a long
// description can't make the synced data too big: { location, description, guests, links }.
function cleanDetails(raw = {}) {
  const text = (value, max) => String(value || "").replace(/\r/g, "").trim().slice(0, max);
  const links = [...new Set((raw.links || []).map(String))].filter(link => {
    try {
      const { protocol, hostname, pathname } = new URL(link);
      // Google Meet's own pages ("/calendarsettings") are not meetings; a meeting is "/abc-defg-hij".
      if (hostname === "meet.google.com" && !/^\/[a-z]{3}-[a-z]{4}-[a-z]{3}$/.test(pathname)) return false;
      return protocol === "https:" && VIDEO_HOST.test(hostname);
    } catch { return false; }
  // A Meet link's tracking parameters are dropped, so that it is not listed twice.
  }).map(link => link.startsWith("https://meet.google.com/") ? link.split(/[?#]/)[0] : link).filter((link, i, all) => all.indexOf(link) === i).slice(0, 3);
  const emails = new Set();
  const guests = (raw.guests || []).map(g => ({ email: text(g.email, 100).toLowerCase(), name: text(g.name, 80).replace(/\s*\*\s*(?:organi[sz]er|optional)?\s*$/i, "").replace(/\s*organi[sz]er\s*$/i, "") }))
    // A name that is just the address says nothing more.
    .map(g => ({ ...g, name: g.name.toLowerCase().startsWith(g.email) ? "" : g.name }))
    .filter(g => g.email.includes("@") && !emails.has(g.email) && emails.add(g.email)).slice(0, 20);
  return { location: text(raw.location, 200), description: text(raw.description, 800), guests, links };
}
const hasDetails = d => Boolean(d && (d.location || d.description || d.guests.length || d.links.length));

// Google sends clicks on outside links through "google.com/url?q=THE_LINK"; this gives THE_LINK.
function unwrapLink(href) {
  try {
    const url = new URL(href);
    return /(^|\.)google\.[a-z.]+$/.test(url.hostname) && url.pathname === "/url" ? url.searchParams.get("q") || url.searchParams.get("url") || href : href;
  } catch { return href; }
}

// Video meeting links found anywhere in a page's source, which may write "&" and "/"
// in escaped ways. Only those with a path are taken: a bare "zoom.us" is not a meeting.
function videoLinksIn(source) {
  const plain = String(source).replace(/\\u0026|&amp;/g, "&").replace(/\\u003d|&#61;/g, "=").replace(/\\\//g, "/");
  return [...new Set((plain.match(/https:\/\/[\w.-]*(?:zoom\.us|meet\.google\.com|teams\.microsoft\.com|webex\.com)\/[^\s"'<>\\)]+/g) || []))];
}

// The guests in a page's text, which reads "3 guests", then a line for the answers
// ("2 yes, 1 maybe"), then the guests' names and addresses
// (the signed-in guest may have a name and no address). Only the addresses are taken. At most as many addresses
// as the page says there are guests are taken, so that an address in the
// description after the list is not taken for a guest.
function guestsInText(text) {
  const lines = String(text).split("\n").map(l => l.trim()).filter(Boolean);
  const head = lines.findIndex(l => /^\d+ guests?$/i.test(l));
  if (head < 0) return [];
  const max = Number(lines[head].match(/\d+/)[0]);
  const isEmail = l => /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(l);
  const guests = [];
  for (let i = head + 1; i < lines.length && guests.length < max; i++) {
    if (/^\d+ (yes|no|maybe|awaiting|invited)/i.test(lines[i]) || !isEmail(lines[i])) continue;
    // A name line above an address may be the signed-in guest's, who has none, so names are not guessed.
    guests.push({ email: lines[i], name: "" });
  }
  return guests;
}

// The first day named in some text, as "YYYY-MM-DD" ("year" stands in for one that names none), or null.
function dayIn(text, year) {
  const m = String(text).match(new RegExp(`(?:\\b(\\d{1,2})\\s+(${MONTHS.join("|")})|\\b(${MONTHS.join("|")})\\s+(\\d{1,2}))(?:,?\\s+(\\d{4}))?`, "i"));
  if (!m) return null;
  const month = MONTHS.indexOf((m[2] || m[3]).toLowerCase()) + 1;
  return `${m[5] || year}-${String(month).padStart(2, "0")}-${String(m[1] || m[4]).padStart(2, "0")}`;
}

// The days a Google Calendar page shows, { from, to }, if it can be told for sure: a week's
// page is titled "Week of 7 December 2026" and a day's by its date. English only; any other
// page or wording gives null, and then nothing is taken to have been deleted.
function visibleDays(pathname, title, year) {
  const view = String(pathname).match(/\/r\/(week|day)(?:\/|$)/)?.[1];
  if (!view) return null;
  const week = /\bweek of\b/i.test(title);
  if ((view === "week") !== week) return null;
  const from = dayIn(title, year);
  if (!from) return null;
  const [y, m, d] = from.split("-").map(Number);
  const to = view === "day" ? from : new Date(Date.UTC(y, m - 1, d + 6)).toISOString().slice(0, 10);
  return { from, to };
}

// The keys of events no longer on a page that shows the days "range", among those stored
// ("overflow": the page hides some all-day events behind a "+n more", so they cannot be judged).
function missingEvents(stored, found, range, prefix, overflow) {
  // An event stored under an older kind of key is still there if one with its name, day and time is.
  const same = e => `${e.title}|${e.date}|${e.time}`;
  const there = new Set(Object.values(found).map(same));
  return Object.entries(stored).filter(([key, e]) => !e.gone && !(key in found) && !there.has(same(e)) && e.date >= range.from && e.date <= range.to
    && (!e.u || e.u === prefix) && !(overflow && !e.time)).map(([key]) => key);
}

// Reads an event's own page (".../r/eventedit/ID"). The names Google gives the
// page's parts are not published, so this goes by their labels and may need
// adjusting if Google changes them.
function readDetails(doc) {
  // innerText keeps the line breaks between a page's blocks; textContent runs them together.
  const value = selector => { const el = doc.querySelector(selector); return el ? (el.value ?? el.innerText ?? el.textContent) : ""; };
  const description = value('[aria-label="Description" i], [role="textbox"][aria-label*="description" i]');
  let guests = [...doc.querySelectorAll("[data-email], [data-hovercard-id*='@']")].map(el => ({
    email: el.getAttribute("data-email") || el.getAttribute("data-hovercard-id"),
    name: el.getAttribute("data-name") || (el.innerText ?? el.textContent).split("\n")[0] }));
  // An event one was invited to is shown as plain text, so read the guest list from that.
  if (!guests.length) guests = guestsInText(doc.body?.innerText || "");
  const links = [...doc.querySelectorAll("a[href]")].map(a => unwrapLink(a.href))
    .concat(description.match(/https:\/\/[^\s<>"]+/g) || []);
  return cleanDetails({ location: value('input[aria-label*="location" i]'), description, guests, links });
}

// Goes up when readDetails changes what it finds, so that pages read by an older one are read again.
const READER = 4;

// What identifies an event's title and time, to tell whether its details are out of date.
const eventSignature = e => [e.title, e.date, e.time, e.length].join("|");

// Whether to read an event's page: it has a page to read, hasn't passed, and
// hasn't been read since it last changed (all-day events are read once). One that gave nothing is tried again weekly.
const needsDetails = (e, today, now = Date.now()) => Boolean(e.eid) && !e.gone && e.date >= today &&
  // An all-day event (a birthday, a holiday) already copied from its chip is not opened again.
  !(!e.time && e.detailsAt) &&
  (e.detailsFor !== eventSignature(e) || e.detailsVer !== READER || (!e.details && now - e.detailsAt > 7 * 24 * 60 * 60 * 1000));

// An event as noted when its page gave nothing: read now, so that it isn't opened again for a week.
// What was read before stays, unless the event has changed since.
const detailsUnread = (e, now = Date.now()) => ({ ...e, details: e.detailsFor === eventSignature(e) ? e.details ?? null : null,
  detailsFor: eventSignature(e), detailsAt: now, detailsVer: READER, seen: now });

// The calendar events without those from before yesterday, and no more than 400.
function pruneGcal(events, now = Date.now()) {
  const oldest = new Date(now - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  return Object.fromEntries(Object.entries(events).filter(([, e]) => e.date >= oldest)
    .sort(([, a], [, b]) => b.seen - a.seen).slice(0, 400));
}

// The addresses of the weeks of a Google Calendar to read to see "days" days
// ahead of "now", one a week from this one on, for the account that "tabUrl" is open on.
function calendarWeekUrls(tabUrl, now = new Date(), days = 90) {
  const { origin, pathname } = new URL(tabUrl);
  const prefix = pathname.match(/^\/calendar\/u\/\d+/)?.[0] || "/calendar";
  return Array.from({ length: Math.ceil(days / 7) }, (_, i) => {
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 7 * i, 12);
    return `${origin}${prefix}/r/week/${day.getFullYear()}/${day.getMonth() + 1}/${day.getDate()}`;
  });
}

// Whether limits apply at this moment: switched on, and not on a break.
const restricting = (state, now = new Date()) => state.enabled && !breakUntil(state, now);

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
  return (state.goalHours || []).map(goal => ({ topics: [], sites: [], allowed: [], ...state.goalLimits?.[goal.id], windows: goal.windows }))
    .filter(g => g.windows.length && (g.topics.length || (g.allowOnly ? g.allowed.length : g.sites.length)));
}

const allGroups = state => [...groupsOf(state), ...goalGroups(state)];

// The Goals page's goals ({id, name, met, inactive, slots in minutes}) as active
// goals (neither inactive nor completed) with time windows.
function goalWindows(goals) {
  const clock = m => `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
  return list(goals).filter(g => g && typeof g.id === "string" && !g.met && !g.inactive).map(g => ({
    id: g.id,
    // Work websites were a list of their own, now part of the learning resources: those not yet moved
    // (the Goals page does that when it is opened) are let through the same way.
    ...((list(g.videos).length || list(g.work).length) && { videos: [...list(g.videos), ...list(g.work)] }),
    // A goal with no type, or one not known, counts as work, as on the Goals page.
    work: ![...GOAL_TYPES, ...Object.keys(RENAMED)].includes(g.type) || g.type === "Work",
    windows: list(g.slots).map(s => ({ days: [s.day], start: clock(s.start), end: clock(s.end) })),
  }));
}

// The video, playlist and channel a YouTube address names, as "v:ID", "list:ID" and "ch:@handle" (or
// "ch:channel/ID", "ch:c/name", "ch:user/name"). A channel's own pages (its videos, shorts, playlists)
// name it too. Mixes (RD...) are endless and made up by YouTube, so they are not playlists.
function videoKeys(url) {
  let address;
  try { address = new URL(url); } catch { return []; }
  const { hostname, pathname, searchParams } = address;
  const host = hostname.replace(/^(www|m)\./, "");
  if (host !== "youtube.com" && host !== "youtu.be") return [];
  const video = host === "youtu.be" ? pathname.slice(1)
    : pathname === "/watch" ? searchParams.get("v") : pathname.match(/^\/shorts\/([^/]+)/)?.[1];
  const playlist = searchParams.get("list");
  const id = /^[\w-]+$/;
  let channel = host === "youtube.com" && pathname.match(/^\/(@[^/]+|channel\/[\w-]+|c\/[^/]+|user\/[^/]+)(?:\/|$)/)?.[1];
  try { channel = channel && decodeURIComponent(channel).toLowerCase(); } catch { channel = channel && channel.toLowerCase(); }
  return [...(id.test(video || "") ? [`v:${video}`] : []),
    ...(id.test(playlist || "") && !playlist.startsWith("RD") ? [`list:${playlist}`] : []),
    ...(channel ? [`ch:${channel}`] : [])];
}

// A learning resource other than a YouTube one: a website, page or PDF. Null for
// anything else, including YouTube, where only videos and playlists can be listed.
function pageOf(url) {
  let address;
  try { address = new URL(url); } catch { return null; }
  const host = address.hostname.replace(/^www\./, "");
  if (!/^https?:$/.test(address.protocol) || /^(m\.)?youtube\.com$|^youtu\.be$/.test(host)) return null;
  for (const name of [...address.searchParams.keys()]) if (/^(utm_|fbclid$|gclid$)/.test(name)) address.searchParams.delete(name);
  const query = address.searchParams.toString() && address.search;
  return { host: address.port ? `${host}:${address.port}` : host, path: address.pathname, query };
}

// A resource covers its own address and those under it, so a bare domain covers
// the whole site. One with a query (?id=1) covers only that page.
function covers(resource, page) {
  if (resource.host !== page.host) return false;
  if (resource.query) return page.path === resource.path && `${page.query}&`.startsWith(`${resource.query}&`);
  const base = resource.path.replace(/\/$/, "");
  return page.path === base || page.path.startsWith(`${base}/`);
}

// What active goals are learnt from: a goal's learning resources ("videos" also holds channels,
// websites and PDFs, as it began with videos only). No limit applies to any of it.
// Only those of goals planned for the day count: a goal with no hours today, or none at all, has no say today.
const goalToday = (goal, now) => list(goal.windows).some(w => list(w.days).includes(now.getDay()));
const resources = (state, now = new Date()) => (state.goalHours || []).filter(g => goalToday(g, now)).flatMap(g => list(g.videos));
const learning = (state, now) => new Set(resources(state, now).flatMap(videoKeys));

// Whether any learning resource is a YouTube channel. A video's page doesn't say whose it is, so
// youtube.js reads the channel off the page.
const channelsListed = (state, now) => resources(state, now).some(r => videoKeys(r).some(key => key.startsWith("ch:")));

function excepted(state, url, now) {
  const keys = learning(state, now);
  if (videoKeys(url).some(key => keys.has(key))) return true;
  const page = pageOf(url);
  return !!page && resources(state, now).map(pageOf).some(resource => resource && covers(resource, page));
}

// The conditions that let learning resources past the blocking rules.
function passConditions(state, now) {
  const videos = [...learning(state, now)].map(key => {
    const [kind, id] = key.split(":");
    // A channel's own pages, whatever the case of its name.
    if (kind === "ch") return { regexFilter: `^https://(www\\.|m\\.)?youtube\\.com/${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([/?#]|$)`, isUrlFilterCaseSensitive: false };
    return { regexFilter: kind === "list" ? `^https://(www\\.|m\\.)?youtube\\.com/.*[?&]list=${id}([&#]|$)`
      : `^https://((www\\.|m\\.)?youtube\\.com/(watch\\?(.*&)?v=|shorts/)|youtu\\.be/)${id}([?&#/]|$)` };
  });
  const pages = resources(state, now).map(pageOf).filter(Boolean).flatMap(({ host, path, query }) => {
    // "^" stands for "/", "?", "&" or the end of the address.
    const base = path.replace(/\/$/, "");
    const rest = query ? `${path}${query}^` : base ? `${base}^` : "/";
    return ["https://", "https://www.", "http://", "http://www."]
      .map(start => ({ urlFilter: `|${start}${host}${rest}`, isUrlFilterCaseSensitive: true }));
  });
  return [...videos, ...pages];
}

const inItsHours = (group, now) => (group.windows.length ? activeUntil(group.windows, now) : null);

// When the restricted hours in progress end, across all groups, or null.
function hoursUntil(state, now = new Date()) {
  const ends = allGroups(state).map(g => inItsHours(g, now)).filter(Boolean);
  return ends.length ? new Date(Math.max(...ends)) : null;
}

// Shorts shelves are hidden during restricted hours, or always if none are set.
function shelvesHidden(state, now = new Date()) {
  return restricting(state, now) && (!!hoursUntil(state, now) || groupsOf(state).every(g => !g.windows.length));
}

// Hover previews play a video without opening it, so they are off during
// restricted hours, and whenever long videos have a daily budget to get around.
function previewsOff(state, now = new Date()) {
  return restricting(state, now) && (state.longLimit !== null || shelvesHidden(state, now));
}

// Allowed topics in force, as separate lists: one from the groups (those in their
// hours, and those with none) and one from the goal whose hours these are.
function activeTopics(state, now = new Date()) {
  if (!restricting(state, now)) return [];
  // Settings saved before topics were shared hold the topics themselves.
  const find = t => (typeof t === "string" ? list(state.topicLibrary).find(shared => shared.id === t) : t);
  const from = groups => groups.filter(g => !g.windows.length || inItsHours(g, now)).flatMap(g => g.topics).map(find).filter(Boolean);
  return [from(groupsOf(state)), from(goalGroups(state))].filter(topics => topics.length);
}

// A video is shown only if every list in force allows it.
const allowed = (title, lists) => lists.every(topics => onTopic(title, topics));

// Whether a Short may be played. Returns null if so, otherwise why not and when
// that lifts. During restricted hours no Shorts are allowed; outside them (or
// all day, if no hours are set) the daily budget applies.
function shortsBlock(state, seen, id, now = new Date()) {
  if (!restricting(state, now)) return null;
  const until = hoursUntil(state, now);
  if (until) return { reason: "hours", until };
  if (seen.includes(id) || seen.length < state.dailyLimit) return null;
  return { reason: "budget", until: at(now, 1, "00:00") };
}

// Long (regular, non-Short) videos have their own daily budget, which applies
// at any hour while restrictions are on.
function longBlock(state, seen, id, now = new Date()) {
  if (!restricting(state, now) || state.longLimit === null || seen.includes(id) || seen.length < state.longLimit) return null;
  return { reason: "long", until: at(now, 1, "00:00") };
}

// Off YouTube, Reels and videos of up to three minutes count as Shorts.
const isShort = (seconds, reel) => reel || seconds <= 180;

// Whether a video off YouTube must not play: any during restricted hours,
// otherwise one that its daily budget has no room for.
function videoBlocked(state, short, id, now = new Date()) {
  if (!restricting(state, now)) return false;
  if (hoursUntil(state, now)) return true;
  return !!(short ? shortsBlock(state, state.seen, id, now) : longBlock(state, state.seenLong, id, now));
}

// "3 watched, 7 left" for today. A null limit means there is no budget.
function tally(watched, limit) {
  return `${watched} watched, ${limit === null ? "no limit" : `${Math.max(0, limit - watched)} left`}`;
}

// Autoplay is always off during restricted hours. At other times it is off only
// if the user has disallowed it.
function autoplayOff(state, now = new Date()) {
  if (!restricting(state, now)) return false;
  return !state.allowAutoplay || !!hoursUntil(state, now);
}

function at(now, dayOffset, hhmm) {
  const [h, m] = hhmm.split(":").map(Number);
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + dayOffset, h, m);
}

// "https://www.Reddit.com/r/x" -> "reddit.com". Returns "" for anything that
// isn't a website, and for sites that must stay reachable or are handled separately.
// YouTube can be listed only among a group's allowed sites.
function cleanDomain(text, youtubeToo = false) {
  if (typeof text !== "string") return "";
  let host;
  try {
    host = new URL(text.includes("://") ? text : `https://${text.trim()}`).hostname;
  } catch {
    return "";
  }
  host = host.replace(/^www\./, "");
  const exempt = (youtubeToo ? /(^|\.)(minclutter\.com|goalshepherd\.(com|in))$/ : /(^|\.)(youtube\.com|minclutter\.com|goalshepherd\.(com|in))$/).test(host);
  return /^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z][a-z0-9-]+$/.test(host) && !exempt ? host : "";
}

const cleanDomains = (list, youtubeToo = false) =>
  [...new Set((Array.isArray(list) ? list : []).map(text => cleanDomain(text, youtubeToo)).filter(Boolean))];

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
  if (!restricting(state, now)) return [];
  return cleanDomains(allGroups(state).filter(g => !g.allowOnly && inItsHours(g, now)).flatMap(g => g.sites));
}

// The site's addresses all serve one set of accounts, so they count as one. The
// name used is the first one, so that earlier sign-ins still match.
const siteOf = origin => /^https:\/\/(www\.)?(minclutter\.com|goalshepherd\.(com|in))$/.test(origin) ? "https://minclutter.com" : origin;

// Reachable even when only listed sites are: Goal Shepherd itself, to change this.
const ALWAYS = ["goalshepherd.com", "goalshepherd.in", "minclutter.com", "localhost", "127.0.0.1"];

// One redirect rule per blocked site, so the blocked page can name it, then one
// per group in its hours that allows only listed sites. A page must get past all
// of them. A group with nothing listed yet blocks nothing. With the extension's
// base address, the page is also told what was blocked (after "#").
// While the morning lock is on, every page but the site's own: { until, hosts }, else null.
const lockOn = (state, now) => state.morningLock && state.morningLock.until > now.getTime() ? state.morningLock : null;
const lockPath = lock => `/blocked.html?reason=morning&until=${lock.until}`;
const lockHosts = lock => [...ALWAYS, ...(lock.hosts || [])];

function blockingRules(state, now = new Date(), base = "") {
  const rule = (id, query, groups, condition) => {
    const path = `/blocked.html?${query}&until=${hoursUntil({ groups }, now).getTime()}`;
    return {
      id,
      action: { type: "redirect", redirect: base ? { regexSubstitution: `${base}${path.slice(1)}#\\0` } : { extensionPath: path } },
      condition: { ...condition, resourceTypes: ["main_frame"], ...((base || !condition.requestDomains) && { regexFilter: "^https?://.*" }) },
    };
  };
  const sites = blockedSites(state, now).map((site, i) => {
    const groups = allGroups(state).filter(g => !g.allowOnly && cleanDomains(g.sites).includes(site));
    return rule(i + 1, `reason=site&site=${site}`, groups, { requestDomains: [site] });
  });
  const only = restricting(state, now)
    ? allGroups(state).filter(g => g.allowOnly && inItsHours(g, now) && cleanDomains(g.allowed, true).length)
    : [];
  const rules = [...sites, ...only.map((g, i) => rule(sites.length + i + 1, "reason=only", [g],
    { excludedRequestDomains: [...cleanDomains(g.allowed, true), ...ALWAYS] }))];
  // Above every other rule, including those that let a goal's own pages through.
  const lock = lockOn(state, now);
  const locking = lock ? [{ id: 9000, priority: 3,
    action: { type: "redirect", redirect: base ? { regexSubstitution: `${base}${lockPath(lock).slice(1)}#\\0` } : { extensionPath: lockPath(lock) } },
    condition: { excludedRequestDomains: lockHosts(lock), resourceTypes: ["main_frame"], regexFilter: "^https?://.*" } }] : [];
  if (!rules.length) return locking;
  const passes = passConditions(state, now).map((condition, i) => ({
    id: rules.length + i + 1, priority: 2, action: { type: "allow" }, condition: { ...condition, resourceTypes: ["main_frame"] },
  }));
  return [...rules, ...passes, ...locking];
}

// The blocked page to show instead of this address, or null if it is allowed.
function blockedPath(url, state, now = new Date()) {
  if (!/^https?:/.test(url)) return null;
  const host = new URL(url).hostname;
  const within = site => host === site || host.endsWith(`.${site}`);
  const lock = lockOn(state, now);
  if (lock && !lockHosts(lock).some(within)) return `${lockPath(lock)}#${url}`;
  if (excepted(state, url, now)) return null;
  const rule = blockingRules(state, now).filter(r => r.action.type === "redirect").find(({ condition }) =>
    condition.requestDomains ? condition.requestDomains.some(within) : !condition.excludedRequestDomains.some(within));
  return rule ? `${rule.action.redirect.extensionPath}#${url}` : null;
}

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const list = value => (Array.isArray(value) ? value : []);

function cleanTopic(t) {
  if (!t || typeof t.name !== "string" || !Array.isArray(t.phrases)) return null;
  const phrases = t.phrases.filter(p => typeof p === "string" && words(p)).map(p => p.trim());
  const name = t.name.trim() || phrases[0];
  return name ? { name, phrases } : null;
}

// Collects topics into one library. share() turns what a group holds (an id, or
// a topic saved before they were shared) into an id, or null if it is no good.
// Topics with the same name become one, with all their keyphrases.
function topicShelf(saved) {
  const topics = new Map();
  for (const t of list(saved)) {
    const topic = cleanTopic(t);
    if (topic && typeof t.id === "string") topics.set(t.id, { id: t.id, ...topic });
  }
  function share(t) {
    if (typeof t === "string") return topics.has(t) ? t : null;
    const topic = cleanTopic(t);
    if (!topic) return null;
    const name = topic.name.toLowerCase();
    const same = [...topics.values()].find(other => other.name.toLowerCase() === name);
    if (same) {
      same.phrases = [...new Set([...same.phrases, ...topic.phrases])];
      return same.id;
    }
    let id = `topic-${name}`;
    while (topics.has(id)) id += "+";
    topics.set(id, { id, ...topic });
    return id;
  }
  return { share, all: () => [...topics.values()] };
}

function cleanGroup(g, share) {
  return {
    name: (typeof g?.name === "string" && g.name.trim()) || "Group",
    windows: list(g?.windows)
      .filter(w => w && Array.isArray(w.days) && TIME.test(w.start) && TIME.test(w.end))
      .map(w => ({ days: w.days.filter(d => [0, 1, 2, 3, 4, 5, 6].includes(d)), start: w.start, end: w.end })),
    topics: [...new Set(list(g?.topics).map(share).filter(Boolean))],
    sites: cleanDomains(g?.sites),
    // When on, only the allowed sites can be visited and "sites" is set aside.
    allowOnly: g?.allowOnly === true,
    allowed: cleanDomains(g?.allowed, true),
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

// The preview image, title and summary a page declares for itself. The image is
// "" if it has none (or only an insecure one).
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
  let description = "";
  for (const [tag] of html.matchAll(/<meta\b[^>]*>/gi)) {
    if (!/\b(property|name)\s*=\s*["'](og:description|description|twitter:description)["']/i.test(tag)) continue;
    const content = tag.match(/\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    description = decode(content?.[1] ?? content?.[2] ?? "");
    if (description) break;
  }
  return { image, title: decode(html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1] || ""), description };
}

function cleanSettings(s) {
  const limit = Math.floor(Number(s && s.dailyLimit));
  const long = s && s.longLimit;
  const shelf = topicShelf(s?.topicLibrary);
  const settings = {
    // null means long videos are not limited.
    longLimit: typeof long === "number" && long >= 0 ? Math.floor(long) : null,
    dailyLimit: limit >= 0 ? limit : DEFAULTS.dailyLimit,
    groups: groupsOf(s || {}).map(g => cleanGroup(g, shelf.share)),
    // Left out if not given, so that saving without it keeps what is stored.
    ...(s?.goalLimits && { goalLimits: Object.fromEntries(Object.entries(s.goalLimits).map(([id, g]) => {
      const { name, windows, ...limits } = cleanGroup(g, shelf.share);
      return [id, limits];
    })) }),
  };
  // Read last, once every group and goal has added its topics.
  const breaksPerDay = breakLimit(Math.floor(Number(s?.breaksPerDay ?? NaN)), maxBreaks({ goalHours: s?.goalHours }));
  return { ...settings, breaksPerDay, topicLibrary: shelf.all() };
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

if (typeof module !== "undefined") module.exports = { BREAKS_PER_DAY, breakLimit, maxBreaks, dayIn, visibleDays, missingEvents, READER, guestsInText, unwrapLink, videoLinksIn, cleanDetails, hasDetails, readDetails, eventSignature, needsDetails, detailsUnread, calendarWeekUrls, parseChip, pruneGcal, addSave, saveTime, videoKeys, channelsListed, excepted, breakUntil, startBreak, siteOf, goalWindows, allowed, pagePreview, addToQueue, hoursUntil, shelvesHidden, previewsOff, activeTopics, blockedPath, blockingRules, cleanDomain, topSites, blockedSites, autoplayOff, tally, longBlock, shortsBlock, isShort, videoBlocked, activeUntil, cleanSettings, onTopic, words };
