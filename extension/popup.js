const api = globalThis.browser || globalThis.chrome;
const box = document.getElementById("enabled");

async function render() {
  const s = await api.storage.local.get({ ...DEFAULTS, day: "", seen: [] });
  const used = s.day === new Date().toDateString() ? s.seen.length : 0;
  box.checked = s.enabled;
  document.getElementById("status").textContent =
    `${used} of ${s.dailyLimit} Shorts used today. ` +
    (!s.enabled ? "Restrictions are off." : activeUntil(s.windows) ? "Restrictions apply now." : "Outside restricted hours.");
}

box.addEventListener("change", async () => {
  await api.storage.local.set({ enabled: box.checked });
  render();
});
render();
