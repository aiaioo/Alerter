// Lets the pages on minclutter.com read and change the extension's limits and queue.
const api = globalThis.browser || globalThis.chrome;

// Read once per page load, because searching history is comparatively slow.
let history;
function recentHistory() {
  history ||= api.runtime.sendMessage({ type: "history" });
  return history;
}

const onQueue = location.pathname.startsWith("/queue");

// Copies the goals' hours from this site's storage into the extension. A site
// that has never had a goal leaves the copy alone.
async function copyGoals() {
  const stored = localStorage.getItem("minclutter-goals");
  if (stored === null || !api.runtime?.id) return;
  try {
    await api.storage.local.set({ goalHours: goalWindows(JSON.parse(stored)) });
  } catch (error) {
    console.error(error);
  }
}
window.addEventListener("storage", event => { if (event.key === "minclutter-goals") copyGoals(); });
copyGoals();

async function send() {
  if (!api.runtime?.id) return; // orphaned by an extension reload
  if (onQueue) {
    const { queue } = await api.storage.local.get({ queue: [] });
    window.postMessage({ from: "minclutter-extension", queue }, location.origin);
    return;
  }
  const s = await api.storage.local.get({ ...DEFAULTS, day: "", seen: [], seenLong: [] });
  const today = s.day === new Date().toDateString();
  const usage = { shorts: today ? s.seen.length : 0, long: today ? s.seenLong.length : 0 };
  const suggestions = topSites((await recentHistory()) || []);
  window.postMessage({ from: "minclutter-extension", enabled: s.enabled, allowAutoplay: s.allowAutoplay, usage, suggestions, allowLists: true, settings: cleanSettings(s) }, location.origin);
}

window.addEventListener("message", async event => {
  if (event.source !== window || event.origin !== location.origin) return;
  const msg = event.data;
  if (!msg || msg.from !== "minclutter-page" || !api.runtime?.id) return;
  if (msg.type === "goals") return copyGoals();
  if (msg.type === "save") await api.storage.local.set(cleanSettings(msg.settings));
  if (msg.type === "toggle") await api.storage.local.set({ enabled: msg.enabled === true });
  if (msg.type === "autoplay") await api.storage.local.set({ allowAutoplay: msg.allow === true });
  if (msg.type === "unqueue") {
    const { queue } = await api.storage.local.get({ queue: [] });
    await api.storage.local.set({ queue: queue.filter(item => item.url !== msg.url) });
  }
  send();
});
// Keeps the page's switch and counts up to date.
api.storage.onChanged.addListener(changes => {
  if (changes.enabled || changes.seen || changes.seenLong || changes.day || (onQueue && changes.queue)) send();
});
send();
