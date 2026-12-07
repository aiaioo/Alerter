const api = globalThis.browser || globalThis.chrome;
const box = document.getElementById("enabled");

async function render() {
  const s = await api.storage.local.get({ ...DEFAULTS, day: "", seen: [], seenLong: [] });
  const today = s.day === new Date().toDateString();
  box.checked = s.enabled;
  document.getElementById("shorts").textContent = "Shorts: " + tally(today ? s.seen.length : 0, s.dailyLimit);
  document.getElementById("long").textContent = "Long videos: " + tally(today ? s.seenLong.length : 0, s.longLimit);
  document.getElementById("status").textContent =
    !s.enabled ? "Restrictions are off."
    : s.windows.length && activeUntil(s.windows) ? "Restricted hours: Shorts are not allowed."
    : "";
}

box.addEventListener("change", async () => {
  await api.storage.local.set({ enabled: box.checked });
  render();
});
render();
