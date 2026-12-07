const api = globalThis.browser || globalThis.chrome;
let busy = false;

async function check() {
  if (busy) return;
  busy = true;
  try {
    const state = await api.storage.local.get({ ...DEFAULTS, day: "", seen: [] });
    const today = new Date().toDateString();
    const seen = state.day === today ? state.seen : [];
    const until = state.enabled ? activeUntil(state.windows) : null;
    document.documentElement.classList.toggle("mindistance-on", !!until);

    const match = location.pathname.match(/^\/shorts\/([^/]+)/);
    if (!match || seen.includes(match[1])) return;
    if (until && seen.length >= state.dailyLimit) {
      // The budget resets at midnight, so the block never outlasts the day.
      const midnight = at(new Date(), 1, "00:00");
      location.replace(api.runtime.getURL("blocked.html") + "?until=" + Math.min(until, midnight));
      return;
    }
    await api.storage.local.set({ day: today, seen: [...seen, match[1]] });
  } finally {
    busy = false;
  }
}

// YouTube changes pages without reloading, so poll instead of relying on load.
setInterval(check, 500);
check();
