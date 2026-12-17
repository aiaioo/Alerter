// Keeps the browser's blocking rules in step with the settings and the clock.
// Chrome runs this as a service worker; Firefox loads rules.js from the manifest.
if (typeof importScripts === "function") importScripts("rules.js", "playback-core.js", "instructions.js", "morninglock.js", "alarmsound.js", "sync.js", "tabtime.js");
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
// Changes made here sync at once (above); changes made on the site are fetched on a timer, which is
// also when this device checks in with the site. The device that sounds the alarms does so every 15
// minutes; the others every 30, with just the check-in (a small request) unless an hour has passed
// since a full sync. An other takes over as soon as it sees the first has stopped checking in. Each
// time is the interval from the last, give or take a quarter of it, so that devices don't all call together.
const FULL_SYNC_EVERY = 55 * 60000;
const nextSync = (mine, now = Date.now()) => {
  const minutes = mine ? 15 : 30;
  return now + (minutes + (Math.random() * 2 - 1) * minutes / 4) * 60000;
};
async function scheduleSync(replace) {
  const { alerter = null } = await api.storage.local.get("alerter");
  const set = await api.alarms.get("sync");
  // An old version made this alarm repeat every few minutes.
  if (!set || set.periodInMinutes || replace) api.alarms.create("sync", { when: nextSync(alerter?.mine === true) });
}
scheduleSync();
api.alarms.onAlarm.addListener(({ name }) => {
  if (name !== "sync") return;
  scheduleSync(true).catch(console.error); // before the sync, so a failing one can't end the calls
  checkIn().catch(console.error);
});
async function checkIn() {
  const { alerter = null, fullSyncAt = 0 } = await api.storage.local.get(["alerter", "fullSyncAt"]);
  if (!alerter || alerter.mine || Date.now() - fullSyncAt >= FULL_SYNC_EVERY) return sync();
  // Having become the one that sounds the alarms, it takes the site's latest instructions first.
  syncing = syncing.then(() => beat(api)).then(mine => mine && syncNow(api)).catch(console.error);
}
// Learning that this device now sounds the alarms (or no longer does) changes how soon it calls next.
api.storage.onChanged.addListener(changes => {
  const [was, now] = [changes.alerter?.oldValue?.mine === true, changes.alerter?.newValue?.mine === true];
  if (changes.alerter && was !== now) scheduleSync(true).catch(console.error);
});
sync();

// Looks ahead on Google Calendar. When a calendar page is open, one tab is opened
// in the background and taken through the coming weeks, then through the pages of
// events whose details haven't been read, and closed. gcal.js reads each page.
// The next 4 weeks are read every 2 hours, the full 90 days once a week; details
// are read as they are needed, up to 25 events a time. A calendar page opening,
// and a timer, both ask for a look. The tab already open is not moved.
const NEAR = { days: 28, every: 2 * 60 * 60 * 1000 };
const FAR = { days: 90, every: 7 * 24 * 60 * 60 * 1000 };
const DETAILS_PER_LOOK = 25;
const PAGE_TIMEOUT = 8000;
const RETRY_UNREAD = 7 * 24 * 60 * 60 * 1000;
let worker = null; // the ID of the one background tab
let reading = null; // ends the wait for the page being read
let lookingAhead = false;

// The tabs opened to read the calendar are written down, so that they are closed even if the
// extension is restarted before it gets to: a restart forgets "worker", and the tab would stay.
const tabsOpened = async () => (await api.storage.local.get({ gcalTabs: [] })).gcalTabs;
async function closeOpenedTabs() {
  const ids = await tabsOpened();
  await api.storage.local.set({ gcalTabs: [] });
  for (const id of ids) await api.tabs.remove(id).catch(() => {});
  worker = null;
}

// Takes the background tab to an address and waits for gcal.js to say it has read
// the page, or gives up on it.
async function visit(url) {
  let loaded;
  const wait = new Promise(done => (loaded = done));
  if (worker !== null) {
    try {
      await api.tabs.update(worker, { url });
    } catch {
      worker = null; // closed from under us: open another
    }
  }
  if (worker === null) {
    // Any left from before are closed first: there is never more than one.
    await closeOpenedTabs();
    worker = (await api.tabs.create({ url, active: false })).id;
    await api.storage.local.set({ gcalTabs: [worker] });
  }
  reading = loaded;
  setTimeout(loaded, PAGE_TIMEOUT);
  await wait;
  reading = null;
}

const closeWorker = closeOpenedTabs;
// Anything left open by a run that was cut short, such as by the browser restarting the extension.
closeOpenedTabs().catch(console.error);
// If the tab is closed by hand, it is forgotten.
api.tabs.onRemoved.addListener(async id => {
  if (id === worker) worker = null;
  const ids = await tabsOpened();
  if (ids.includes(id)) await api.storage.local.set({ gcalTabs: ids.filter(i => i !== id) });
});

// Today as "YYYY-MM-DD", in local time.
const today = () => new Date().toLocaleDateString("sv");

async function lookAhead() {
  // Claimed before anything is awaited: two asks arriving together (a calendar page loading and
  // the timer) would otherwise both get past, and each open a tab of its own.
  if (lookingAhead) return;
  lookingAhead = true;
  try {
    await lookAheadOnce();
  } finally {
    lookingAhead = false;
    await closeWorker();
  }
}

async function lookAheadOnce() {
  if (!(await api.storage.local.get({ gcalSync: true })).gcalSync) return;
  // The extension's own background tab is not a calendar the person has open.
  const mine = new Set(await tabsOpened());
  const open = (await api.tabs.query({ url: "https://calendar.google.com/*" })).filter(tab => !mine.has(tab.id));
  if (!open.length) return;
  const { gcalNear, gcalFar, gcal } = await api.storage.local.get({ gcalNear: 0, gcalFar: 0, gcal: {} });
  const now = Date.now();
  // The far look includes the near one, so it counts as both.
  const far = now - gcalFar >= FAR.every;
  const due = far || now - gcalNear >= NEAR.every;
  // Pages that gave nothing, by event ID, with when. Kept apart from the events, which a sync or a
  // calendar page may write over, so that such a page is never opened again and again.
  const { gcalUnread } = await api.storage.local.get({ gcalUnread: {} });
  const unread = Object.fromEntries(Object.entries(gcalUnread).filter(([, at]) => now - at < RETRY_UNREAD));
  const wanted = e => needsDetails(e, today(), Date.now()) && !(e.eid in unread);
  if (!due && !Object.values(gcal).some(wanted)) return;
  {
    if (due) {
      await api.storage.local.set(far ? { gcalNear: now, gcalFar: now } : { gcalNear: now });
      // One pass for each account that has a calendar open.
      const weeks = new Set(open.flatMap(tab => calendarWeekUrls(tab.url, new Date(), (far ? FAR : NEAR).days)));
      for (const url of weeks) await visit(url);
    }
    // The weeks just read may have shown new events.
    const latest = (await api.storage.local.get({ gcal: {} })).gcal;
    const pending = Object.entries(latest).filter(([, e]) => wanted(e))
      .sort(([, a], [, b]) => a.date.localeCompare(b.date)).slice(0, DETAILS_PER_LOOK);
    for (const [key, e] of pending) {
      if (e.eid in unread) continue; // the same event under another day
      // Written down before the page is opened, in case the extension is restarted while reading it.
      unread[e.eid] = Date.now();
      await api.storage.local.set({ gcalUnread: unread });
      const started = unread[e.eid];
      await visit(`https://calendar.google.com${e.u || "/calendar"}/r/eventedit/${e.eid}`);
      // A page that gave nothing is noted, so that it isn't opened again at once.
      const { gcal: after } = await api.storage.local.get({ gcal: {} });
      const was = after[key];
      if (was?.detailsAt >= started) {
        delete unread[e.eid];
        await api.storage.local.set({ gcalUnread: unread });
      }
      if (was && needsDetails(was, today())) {
        await api.storage.local.set({ gcal: { ...after, [key]: detailsUnread(was) } });
      }
    }
  }
}

// Checked every minute, as well as when a calendar page loads, since the tab may
// stay open for days. It does nothing until a look is due.
api.alarms.onAlarm.addListener(() => lookAhead().catch(console.error));

api.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg?.type === "heard") { heardHere(api).catch(console.error); return; }
  if (msg?.type === "prelude-over") { preludeOver(api).catch(console.error); return; }
  // The alarm was put off, here (deferHere asks the site to) or on a page of the site, which asks it itself.
  if (msg?.type === "defer") { deferHere(api).then(done => done && sync()).catch(console.error); return; }
  if (msg?.type === "delay-goal") { delayHere(api).then(() => sync()).catch(console.error); return; }
  if (msg?.type === "defer-stop") { api.storage.local.remove(["alarmPopup", "ringing"]).then(() => sync()).catch(console.error); return; }
  if (msg?.type === "gcal-open" && sender.tab?.id !== worker) lookAhead().catch(console.error);
  if (msg?.type === "gcal-read" && sender.tab?.id === worker) reading?.();
  if (msg?.type === "gcal-open" || msg?.type === "gcal-read") return;
  // "Check now" on the account page: both looks are due at once, if there is a calendar open to start from.
  if (msg?.type === "gcal-check") {
    (async () => {
      if (!(await api.storage.local.get({ gcalSync: true })).gcalSync) return reply({ result: "off" });
      const mine = new Set(await tabsOpened());
      if (!(await api.tabs.query({ url: "https://calendar.google.com/*" })).some(tab => !mine.has(tab.id))) return reply({ result: "closed" });
      await api.storage.local.set({ gcalNear: 0, gcalFar: 0 });
      lookAhead().catch(console.error);
      reply({ result: "started" });
    })();
    return true;
  }
  if (msg?.type === "sync" || msg?.type === "link") {
    // The address comes from the browser, not from the page.
    const base = new URL(sender.url).origin;
    // Where the site is signed in, for links to its pages (the account's address may be an old one).
    api.storage.local.set({ siteOrigin: base });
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
  if (changes.enabled || changes.groups || changes.goalHours || changes.goalLimits || changes.breaks || changes.morningLock) schedule();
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
// Alarms of the daily routine sound from here, once a minute.
// The morning lock turns on and off with the clock. When it
// turns on, tabs already open on other sites are sent to the blocked page too.
async function updateLock() {
  if (!(await refreshLock(api))) return;
  await schedule();
  const state = await api.storage.local.get(DEFAULTS);
  if (!state.morningLock) return;
  for (const tab of await api.tabs.query({})) {
    const path = tab.url && blockedPath(tab.url, state);
    if (path) await api.tabs.update(tab.id, { url: api.runtime.getURL(path) }).catch(() => {});
  }
}
api.storage.onChanged.addListener(changes => { if (changes.instructions || changes.account) updateLock().catch(console.error); });
updateLock().catch(console.error);

api.alarms.onAlarm.addListener(({ name }) => {
  if (name === "hours") { updateLock().catch(console.error); soundDueAlarms(api).catch(console.error); expirePopup(api).catch(console.error); }
  if (name === "hours") checkPrelude(api).catch(console.error);
  if (name === "prelude") preludeOver(api).catch(console.error);
  if (name === "ring") { syncHeard(api).then(() => ringAgain(api)).catch(console.error); }
});
// "I heard you" in a popup removes "ringing"; the sounds and the icon follow.
api.storage.onChanged.addListener(changes => {
  // "I heard you" removed the popup or the ringing state; the sounds and the icon follow.
  const gone = [changes.alarmPopup, changes.ringing].filter(c => c && !c.newValue && c.oldValue);
  if (!gone.length) return;
  // The popup gone, by "I heard you" or "Defer": the music before the alarm stops, and the alarm with it.
  if (changes.alarmPopup && !changes.alarmPopup.newValue) dropPrelude(api).catch(console.error);
  stopRinging(api);
  // Tells the site, so that the user's other devices stop too.
  tellHeard(api, gone.flatMap(c => [...(c.oldValue.ids || []), ...(c.oldValue.hid ? [c.oldValue.hid] : [])]));
});
soundDueAlarms(api).catch(console.error);
showAccountBadge(api).catch(console.error);
api.storage.onChanged.addListener(changes => { if (changes.alarmsStatus) showAccountBadge(api).catch(console.error); });
api.storage.onChanged.addListener(changes => { if (changes.alarmsInBrowser) sync(); });
schedule();
// Registering these wakes the script when the browser starts or the extension updates.
api.runtime.onStartup.addListener(schedule);
api.runtime.onInstalled.addListener(schedule);

// Which tab is in front, and for how long (tabtime.js): its address, and when its time in front
// began and ended. Kept on this device only, so that the Plan page can later show it, to work out
// which goal each stretch of time went to. Not kept for private windows, while the browser is not the
// window in front, or while the user is away (unless the tab is playing sound).
const IDLE_SECONDS = 120;
let tracking = Promise.resolve();

async function trackTabs() {
  const { trackTabs: on = true, tabNow = null, tabLog = [] } = await api.storage.local.get({ trackTabs: true, tabNow: null, tabLog: [] });
  const now = Date.now();
  let state = recover({ current: tabNow, log: tabLog }, now);
  let url = null, at = now;
  if (on) {
    const win = await api.windows.getLastFocused().catch(() => null);
    const [tab] = win?.focused ? await api.tabs.query({ active: true, windowId: win.id }) : [];
    const away = (await api.idle.queryState(IDLE_SECONDS).catch(() => "active")) !== "active";
    if (tab && !tab.incognito && !win.incognito && (!away || tab.audible)) url = tab.url;
    // Someone who has been away since some time ago stopped then, not now.
    else if (tab && away && state.current) at = Math.max(now - IDLE_SECONDS * 1000, state.current.seen);
  }
  const next = trackTo(state, url, at);
  if (next === state && state.current === tabNow) return;
  await api.storage.local.set({ [TAB_STATE]: next.current, [TAB_LOG]: next.log });
}
const track = () => (tracking = tracking.then(trackTabs).catch(console.error));
api.tabs.onActivated.addListener(track);
api.tabs.onUpdated.addListener((id, change) => { if (change.url || change.status === "complete") track(); });
api.windows.onFocusChanged.addListener(track);
api.idle.setDetectionInterval?.(IDLE_SECONDS);
api.idle.onStateChanged.addListener(track);
api.storage.onChanged.addListener(changes => { if (changes.trackTabs) track(); });
api.alarms.onAlarm.addListener(({ name }) => { if (name === "hours") track(); });
api.runtime.onStartup.addListener(track);
track();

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
