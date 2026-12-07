// Lets the settings page on minclutter.com read and save the extension's limits.
const api = globalThis.browser || globalThis.chrome;

async function send() {
  if (!api.runtime?.id) return; // orphaned by an extension reload
  const s = await api.storage.local.get(DEFAULTS);
  window.postMessage({ from: "minclutter-extension", enabled: s.enabled, settings: cleanSettings(s) }, location.origin);
}

window.addEventListener("message", async event => {
  if (event.source !== window || event.origin !== location.origin) return;
  const msg = event.data;
  if (!msg || msg.from !== "minclutter-page" || !api.runtime?.id) return;
  if (msg.type === "save") await api.storage.local.set(cleanSettings(msg.settings));
  if (msg.type === "toggle") await api.storage.local.set({ enabled: msg.enabled === true });
  send();
});
// Keeps the page's switch in step with the toolbar popup.
api.storage.onChanged.addListener(changes => {
  if (changes.enabled) send();
});
send();
