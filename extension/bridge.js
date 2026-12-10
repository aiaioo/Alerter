// Lets the Goal Shepherd site's pages read and change the extension's limits and queue.
const api = globalThis.browser || globalThis.chrome;

// Read once per page load, because searching history is comparatively slow.
let history;
function recentHistory() {
  history ||= api.runtime.sendMessage({ type: "history" });
  return history;
}

const onQueue = location.pathname.startsWith("/queue");

// A signed-in page names its user. Nothing is sent to the page until the
// extension's copy is that account's and up to date, so that old settings are
// never shown and then saved over newer ones.
const user = document.querySelector('meta[name="minclutter-user"]')?.content;
let ready = false;

async function connect() {
  if (!user) return;
  const { account } = await api.storage.local.get({ account: null });
  // The page answers with a "link" message carrying a new token.
  if (!account?.token || account.owner !== `${siteOf(location.origin)} ${user}`) {
    window.postMessage({ from: "minclutter-link" }, location.origin);
    return;
  }
  await api.runtime.sendMessage({ type: "sync" });
  ready = true;
  send();
}

async function send() {
  if (!ready || !api.runtime?.id) return; // not synced, or orphaned by an extension reload
  if (onQueue) {
    const { queue } = await api.storage.local.get({ queue: [] });
    window.postMessage({ from: "minclutter-extension", queue }, location.origin);
    return;
  }
  const s = await api.storage.local.get({ ...DEFAULTS, day: "", seen: [], seenLong: [] });
  const today = s.day === new Date().toDateString();
  const usage = { shorts: today ? s.seen.length : 0, long: today ? s.seenLong.length : 0 };
  const suggestions = topSites((await recentHistory()) || []);
  window.postMessage({ from: "minclutter-extension", enabled: s.enabled, allowAutoplay: s.allowAutoplay, gcalSync: s.gcalSync, usage, suggestions, breaks: s.breaks, maxBreaks: maxBreaks(s), allowLists: true, settings: cleanSettings(s) }, location.origin);
}

window.addEventListener("message", async event => {
  if (event.source !== window || event.origin !== location.origin) return;
  const msg = event.data;
  if (!msg || msg.from !== "minclutter-page" || !api.runtime?.id) return;
  if (msg.type === "link") {
    await api.runtime.sendMessage({ type: "link", token: msg.token, user: String(msg.user) });
    ready = String(msg.user) === user;
    return send();
  }
  if (msg.type === "goals") return api.runtime.sendMessage({ type: "sync" });
  // "I heard you" on the page silences the extension's alarm too.
  if (msg.type === "stop-alarm") return api.runtime.sendMessage({ type: "heard" });
  // "Defer 30 minutes" on the page: the extension's alarm stops, without saying anything more.
  if (msg.type === "defer-alarm") return api.runtime.sendMessage({ type: "defer-stop" });
  if (!ready) return;
  // The addresses of the tabs that were in front between two times (ms), and for how long: for the
  // Plan page, which keeps none of it. They stay in the extension.
  if (msg.type === "tabs") {
    const { tabNow = null, tabLog = [], trackTabs = true } = await api.storage.local.get({ tabNow: null, tabLog: [], trackTabs: true });
    const spans = spansBetween({ current: tabNow, log: tabLog }, Number(msg.start), Number(msg.end), Date.now());
    return window.postMessage({ from: "minclutter-extension", tabSpans: { start: msg.start, end: msg.end, tracking: trackTabs, spans } }, location.origin);
  }
  if (msg.type === "save") await api.storage.local.set(cleanSettings(msg.settings));
  if (msg.type === "toggle") await api.storage.local.set({ enabled: msg.enabled === true });
  if (msg.type === "gcalcheck") {
    const answer = await api.runtime.sendMessage({ type: "gcal-check" }).catch(() => null);
    return window.postMessage({ from: "minclutter-extension", gcalCheck: answer?.result || "closed" }, location.origin);
  }
  if (msg.type === "gcalsync") await api.storage.local.set({ gcalSync: msg.on === true });
  if (msg.type === "autoplay") await api.storage.local.set({ allowAutoplay: msg.allow === true });
  if (msg.type === "break") {
    const { breaks } = await api.storage.local.get({ breaks: [] });
    const { breaksPerDay } = await api.storage.local.get({ breaksPerDay: DEFAULTS.breaksPerDay });
    const next = startBreak(breaks, new Date(), breaksPerDay);
    if (next) await api.storage.local.set({ breaks: next });
  }
  if (msg.type === "unqueue") {
    const { queue } = await api.storage.local.get({ queue: [] });
    await api.storage.local.set({ queue: queue.filter(item => item.url !== msg.url) });
  }
  if (msg.type === "done") {
    const { queue } = await api.storage.local.get({ queue: [] });
    await api.storage.local.set({ queue: queue.map(item => item.url === msg.url
      ? { ...item, done: msg.done ? Date.now() : null } : item) });
  }
  send();
});
// Keeps the page's switch and counts up to date.
api.storage.onChanged.addListener(changes => {
  if (changes.enabled || changes.gcalSync || changes.seen || changes.seenLong || changes.day || changes.breaks || (onQueue && changes.queue)) send();
});
connect();

// Tells the page that the extension sounds the alarms, so that it doesn't sound them too.
// Only while it is signed in and has alarms that reach today: otherwise the page sounds them itself,
// while it is open (and signed in, as it has to be to have them).
const markAlarms = async () => {
  const { alarmsInBrowser = true, instructions = null, account = null, ringing = null, alarmPopup = null } = await api.storage.local.get({ alarmsInBrowser: true, instructions: null, account: null, ringing: null, alarmPopup: null });
  const now = new Date(), pad = n => String(n).padStart(2, "0");
  const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  document.documentElement.dataset.alarmsBy = alarmsInBrowser && account?.token && instructions && instructions.through >= today ? "extension" : "";
  // So that the page can show a button to say the alarm was heard.
  document.documentElement.dataset.ringing = ringing ? "1" : "";
  // Whether the alarm that is ringing can be deferred: "wake" or "sleep".
  document.documentElement.dataset.defer = ringing?.defer || alarmPopup?.defer || "";
};
markAlarms();
api.storage.onChanged.addListener(changes => { if (changes.alarmsInBrowser || changes.instructions || changes.account || changes.ringing || changes.alarmPopup) markAlarms(); });
setInterval(() => { if (api.runtime?.id) markAlarms(); }, 60000); // midnight can pass with the page open
