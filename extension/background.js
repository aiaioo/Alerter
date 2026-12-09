// Keeps the browser's blocking rules in step with the settings and the clock.
// Chrome runs this as a service worker; Firefox loads rules.js from the manifest.
if (typeof importScripts === "function") importScripts("rules.js", "sync.js");
const api = globalThis.browser || globalThis.chrome;

async function update() {
  const addRules = blockingRules(await api.storage.local.get(DEFAULTS), new Date(), api.runtime.getURL(""));
  const old = await api.declarativeNetRequest.getDynamicRules();
  await api.declarativeNetRequest.updateDynamicRules({ removeRuleIds: old.map(rule => rule.id), addRules });
}

// One update at a time, so two of them can't both try to add the rule.
let queue = Promise.resolve();
const schedule = () => (queue = queue.then(update).catch(console.error));

// Backs up the rules above, which only see network requests: a page served from
// a site's own cache or preloaded by the browser can get past them.
api.tabs.onUpdated.addListener(async (tabId, change, tab) => {
  const url = change.url || (change.status === "loading" && tab.url);
  if (!url) return;
  const path = blockedPath(url, await api.storage.local.get(DEFAULTS));
  if (path) await api.tabs.update(tabId, { url: api.runtime.getURL(path) });
});

// One sync, or change of account, at a time.
let syncing = Promise.resolve();
const sync = (before = () => {}) => (syncing = syncing.then(before).then(() => syncNow(api)).catch(console.error));
api.storage.onChanged.addListener(changes => {
  if (SYNCED.some(key => changes[key])) sync();
});
api.alarms.onAlarm.addListener(() => sync());
sync();

// Looks ahead on Google Calendar. When a calendar page is open, each coming week
// is opened in a tab in the background, read by gcal.js and closed again. The
// next 4 weeks are read every 2 hours; the full 90 days only once a week, since
// that opens 13 tabs. A calendar page opening, and a timer, both ask for a look.
// The tab already open is not moved.
const NEAR = { days: 28, every: 2 * 60 * 60 * 1000 };
const FAR = { days: 90, every: 7 * 24 * 60 * 60 * 1000 };
const SCAN_TIMEOUT = 8000;
const scanned = new Map(); // tab ID to the function that ends its wait
let lookingAhead = false;

async function scanWeek(url) {
  const tab = await api.tabs.create({ url, active: false });
  // gcal.js says when the page's events have been read; an empty week never does.
  await new Promise(done => {
    scanned.set(tab.id, done);
    setTimeout(done, SCAN_TIMEOUT);
  });
  scanned.delete(tab.id);
  await api.tabs.remove(tab.id).catch(() => {});
}

async function lookAhead() {
  if (lookingAhead) return;
  const open = await api.tabs.query({ url: "https://calendar.google.com/*" });
  if (!open.length) return;
  const { gcalNear, gcalFar } = await api.storage.local.get({ gcalNear: 0, gcalFar: 0 });
  const now = Date.now();
  // The far look includes the near one, so it counts as both.
  const far = now - gcalFar >= FAR.every;
  if (!far && now - gcalNear < NEAR.every) return;
  lookingAhead = true;
  try {
    await api.storage.local.set(far ? { gcalNear: now, gcalFar: now } : { gcalNear: now });
    // One pass for each account that has a calendar open.
    const weeks = new Set(open.flatMap(tab => calendarWeekUrls(tab.url, new Date(), (far ? FAR : NEAR).days)));
    for (const url of weeks) await scanWeek(url);
  } finally {
    lookingAhead = false;
  }
}

// Checked every minute, as well as when a calendar page loads, since the tab may
// stay open for days. It does nothing until a look is due.
api.alarms.onAlarm.addListener(() => lookAhead().catch(console.error));

api.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg?.type === "gcal-open") lookAhead().catch(console.error);
  if (msg?.type === "gcal-read") scanned.get(sender.tab?.id)?.();
  if (msg?.type === "gcal-open" || msg?.type === "gcal-read") return;
  if (msg?.type === "sync" || msg?.type === "link") {
    // The address comes from the browser, not from the page.
    const base = new URL(sender.url).origin;
    sync(msg.type === "link" ? () => linkAccount(api, { base, token: msg.token, user: msg.user }) : undefined)
      .then(() => reply(true));
    return true;
  }
  if (msg?.type !== "history") return;
  const monthAgo = Date.now() - 30 * 24 * 60 * 60 * 1000;
  api.history.search({ text: "", startTime: monthAgo, maxResults: 5000 })
    .then(items => reply(items.map(({ url, visitCount }) => ({ url, visitCount }))), () => reply([]));
  return true; // the reply is sent asynchronously
});

api.storage.onChanged.addListener(changes => {
  if (changes.enabled || changes.groups || changes.goalHours || changes.goalLimits || changes.breaks) schedule();
  if (changes.breaks) watchBreak();
});

// Brings restrictions back as a break ends, including on tabs opened during it.
async function watchBreak() {
  const end = breakUntil(await api.storage.local.get(DEFAULTS));
  if (end) api.alarms.create("break", { when: end.getTime() });
}
api.alarms.onAlarm.addListener(async ({ name }) => {
  if (name !== "break") return;
  const state = await api.storage.local.get(DEFAULTS);
  for (const tab of await api.tabs.query({})) {
    const path = tab.url && blockedPath(tab.url, state);
    if (path) await api.tabs.update(tab.id, { url: api.runtime.getURL(path) });
  }
});
watchBreak();
api.alarms.onAlarm.addListener(schedule);
api.alarms.create("hours", { periodInMinutes: 1 });
schedule();
// Registering these wakes the script when the browser starts or the extension updates.
api.runtime.onStartup.addListener(schedule);
api.runtime.onInstalled.addListener(schedule);

// Fetches a preview for each newly queued page. Cookies are left out, so this
// sees only what a signed-out visitor would. YouTube thumbnails need no fetch.
async function preview(url) {
  if (/^https?:\/\/(www\.|m\.)?youtube\.com\//.test(url)) return { image: "", title: "" };
  try {
    const response = await fetch(url, { credentials: "omit", signal: AbortSignal.timeout(8000) });
    if (!response.ok || !response.headers.get("content-type")?.includes("text/html")) return { image: "", title: "" };
    return pagePreview((await response.text()).slice(0, 300000), response.url);
  } catch {
    return { image: "", title: "" };
  }
}

async function addPreviews() {
  const { queue } = await api.storage.local.get({ queue: [] });
  for (const { url } of queue.filter(item => item.image === undefined)) {
    const { image, title } = await preview(url);
    // Re-read, since items may have been added or removed during the fetch.
    const latest = (await api.storage.local.get({ queue: [] })).queue;
    await api.storage.local.set({ queue: latest.map(item => item.url === url
      ? { ...item, image, title: item.title === url && title ? title : item.title }
      : item) });
  }
}

let previews = Promise.resolve();
const schedulePreviews = () => (previews = previews.then(addPreviews).catch(console.error));
api.storage.onChanged.addListener(changes => {
  if (changes.queue) schedulePreviews();
});
schedulePreviews();
