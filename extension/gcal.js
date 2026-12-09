// On Google Calendar pages, notes the events on screen so that the Plan page can
// copy them. Only what the page already shows is read. Runs beside the page's own
// scripts, so its names are kept to itself.
(() => {
  const api = globalThis.browser || globalThis.chrome;

  // The year the page is showing, from its address (".../r/week/2026/12/9"), else this year.
  const pageYear = () => location.pathname.match(/\/(\d{4})\/\d{1,2}(?:\/\d{1,2})?(?:\/|$)/)?.[1] || String(new Date().getFullYear());

  // The events now on the page, by key.
  function scan() {
    const found = {};
    for (const chip of document.querySelectorAll("[data-eventchip]")) {
      const event = parseChip(chip.getAttribute("aria-label") || chip.textContent, pageYear());
      if (!event) continue;
      const id = chip.getAttribute("data-eventid") || `${event.title}|${event.time}`;
      found[`${id}@${event.date}`] = event;
    }
    return found;
  }

  let shown = 0;

  async function check() {
    // Reloading or removing the extension orphans this copy of the script: stop it.
    if (!api.runtime?.id) return clearInterval(timer);
    // Background tabs are read too: the extension opens them to see further ahead.
    const found = scan();
    const count = Object.keys(found).length;
    // The same events twice running means the page has finished drawing.
    if (count && count === shown) api.runtime.sendMessage({ type: "gcal-read" }).catch(() => {});
    shown = count;
    if (!count) return;
    const { gcal } = await api.storage.local.get({ gcal: {} });
    const now = Date.now();
    const next = { ...gcal };
    let changed = false;
    for (const [key, event] of Object.entries(found)) {
      const old = gcal[key];
      // Anything new or altered is stamped, so that the newest copy wins when browsers sync.
      if (!old || ["title", "date", "time", "length"].some(field => old[field] !== event[field])) {
        next[key] = { ...event, seen: now };
        changed = true;
      }
    }
    if (changed) await api.storage.local.set({ gcal: pruneGcal(next, now) });
  }

  if (typeof module !== "undefined") return;
  const timer = setInterval(check, 2000);
  // Tells the extension a calendar is open, so that it can look further ahead.
  api.runtime.sendMessage({ type: "gcal-open" }).catch(() => {});
  check();
})();
