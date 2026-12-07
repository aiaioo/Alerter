// Lets the settings page on minclutter.com read and save the extension's limits.
const api = globalThis.browser || globalThis.chrome;

// Read once per page load, because searching history is comparatively slow.
let history;
function recentHistory() {
  history ||= api.runtime.sendMessage({ type: "history" });
  return history;
}

async function send() {
  if (!api.runtime?.id) return; // orphaned by an extension reload
  const s = await api.storage.local.get({ ...DEFAULTS, day: "", seen: [], seenLong: [] });
  const today = s.day === new Date().toDateString();
  const usage = { shorts: today ? s.seen.length : 0, long: today ? s.seenLong.length : 0 };
  const decided = cleanDomains([...groupsOf(s).flatMap(g => g.sites), ...s.keptSites]);
  const suggestions = topSites((await recentHistory()) || [], decided);
  window.postMessage({ from: "minclutter-extension", enabled: s.enabled, allowAutoplay: s.allowAutoplay, usage, suggestions, settings: cleanSettings(s) }, location.origin);
}

window.addEventListener("message", async event => {
  if (event.source !== window || event.origin !== location.origin) return;
  const msg = event.data;
  if (!msg || msg.from !== "minclutter-page" || !api.runtime?.id) return;
  if (msg.type === "save") await api.storage.local.set(cleanSettings(msg.settings));
  if (msg.type === "toggle") await api.storage.local.set({ enabled: msg.enabled === true });
  if (msg.type === "autoplay") await api.storage.local.set({ allowAutoplay: msg.allow === true });
  send();
});
// Keeps the page's switch and counts up to date.
api.storage.onChanged.addListener(changes => {
  if (changes.enabled || changes.seen || changes.seenLong || changes.day) send();
});
send();
