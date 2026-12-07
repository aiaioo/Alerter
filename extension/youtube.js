const api = globalThis.browser || globalThis.chrome;
let busy = false;

const CARDS = "ytd-rich-item-renderer, ytd-video-renderer, ytd-compact-video-renderer, ytd-grid-video-renderer, " +
  "yt-lockup-view-model, ytm-rich-item-renderer, ytm-video-with-context-renderer, ytm-compact-video-renderer";
const TITLE = "#video-title, .yt-lockup-metadata-view-model__title, .yt-lockup-metadata-view-model-wiz__title, h3";

// Runs on every check because YouTube reuses cards for different videos.
function filterTopics(topics) {
  for (const card of document.querySelectorAll(CARDS)) {
    const title = card.querySelector(TITLE)?.textContent.trim();
    // A card whose title hasn't loaded yet is left alone until it has one.
    card.classList.toggle("minclutter-offtopic", !!title && !onTopic(title, topics));
  }
}

async function check() {
  // Reloading or removing the extension orphans this copy of the script: stop it.
  if (!api.runtime?.id) return clearInterval(timer);
  if (busy) return;
  busy = true;
  try {
    const state = await api.storage.local.get({ ...DEFAULTS, day: "", seen: [] });
    const today = new Date().toDateString();
    const seen = state.day === today ? state.seen : [];
    const until = state.enabled ? activeUntil(state.windows) : null;
    document.documentElement.classList.toggle("minclutter-on", !!until);
    filterTopics(until ? state.topics : []);

    const match = location.pathname.match(/^\/shorts\/([^/]+)/);
    if (!match || seen.includes(match[1])) return;
    if (until && seen.length >= state.dailyLimit) {
      // The budget resets at midnight, so the block never outlasts the day.
      const midnight = at(new Date(), 1, "00:00");
      location.replace(api.runtime.getURL("blocked.html") + "?until=" + Math.min(until, midnight));
      return;
    }
    await api.storage.local.set({ day: today, seen: [...seen, match[1]] });
  } catch (error) {
    // A reload can invalidate the context partway through a check.
    if (api.runtime?.id) throw error;
  } finally {
    busy = false;
  }
}

// YouTube changes pages without reloading, so poll instead of relying on load.
const timer = setInterval(check, 500);
check();
