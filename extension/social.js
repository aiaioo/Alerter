// Stops videos, Reels included, on social sites during restricted hours.
const api = globalThis.browser || globalThis.chrome;
let restricted = false;

// A live camera stream is a call, not something to watch: leave it alone.
const stop = video => { if (restricted && video.tagName === "VIDEO" && !video.srcObject) video.pause(); };
// "play" doesn't bubble, so it is caught on the way down.
for (const type of ["play", "playing"]) document.addEventListener(type, event => stop(event.target), true);

async function check() {
  // Reloading or removing the extension orphans this copy of the script: stop it.
  if (!api.runtime?.id) {
    restricted = false;
    return clearInterval(timer);
  }
  try {
    const state = await api.storage.local.get(DEFAULTS);
    restricted = state.enabled && !!hoursUntil(state);
    document.querySelectorAll("video").forEach(stop);
  } catch (error) {
    if (api.runtime?.id) throw error;
  }
}

const timer = setInterval(check, 500);
check();
