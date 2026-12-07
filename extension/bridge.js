// Lets the settings page on mindistance.in read and save the extension's limits.
const api = globalThis.browser || globalThis.chrome;

async function send() {
  const s = await api.storage.local.get(DEFAULTS);
  window.postMessage({ from: "mindistance-extension", settings: cleanSettings(s) }, location.origin);
}

window.addEventListener("message", async event => {
  if (event.source !== window || event.origin !== location.origin) return;
  const msg = event.data;
  if (!msg || msg.from !== "mindistance-page") return;
  if (msg.type === "save") await api.storage.local.set(cleanSettings(msg.settings));
  send();
});
send();
