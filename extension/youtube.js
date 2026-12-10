const api = globalThis.browser || globalThis.chrome;
let busy = false;
let noPreviews = false;

// Any video outside the main and Shorts players is a preview or trailer. "play"
// doesn't bubble, so it is caught on the way down.
const isPreview = video => !video.closest("#movie_player, #shorts-player");
const stopPreview = video => { if (noPreviews && isPreview(video)) video.pause(); };
for (const type of ["play", "playing"]) document.addEventListener(type, event => stopPreview(event.target), true);

const CARDS = "ytd-rich-item-renderer, ytd-video-renderer, ytd-compact-video-renderer, ytd-grid-video-renderer, " +
  "yt-lockup-view-model, ytm-rich-item-renderer, ytm-video-with-context-renderer, ytm-compact-video-renderer";
const TITLE = "#video-title, .yt-lockup-metadata-view-model__title, .yt-lockup-metadata-view-model-wiz__title, h3";

// Runs on every check because YouTube reuses cards for different videos.
function filterTopics(topics, state) {
  for (const card of document.querySelectorAll(CARDS)) {
    const title = card.querySelector(TITLE)?.textContent.trim();
    // A card whose title hasn't loaded yet is left alone until it has one.
    card.classList.toggle("minclutter-offtopic", !!title && !allowed(title, topics) &&
      ![...card.querySelectorAll("a[href]")].some(link => excepted(state, link.href)));
  }
}

// Turns YouTube's autoplay switch off while restricted, and back on afterwards
// if it was this extension that turned it off.
async function setAutoplay(restricted) {
  const button = document.querySelector(".ytp-autonav-toggle-button");
  if (!button) return;
  const on = button.getAttribute("aria-checked") === "true";
  if (restricted && on) {
    await api.storage.local.set({ restoreAutoplay: true });
    button.click();
  } else if (!restricted) {
    const { restoreAutoplay } = await api.storage.local.get({ restoreAutoplay: false });
    if (!restoreAutoplay) return;
    if (!on) button.click();
    await api.storage.local.set({ restoreAutoplay: false });
  }
}

// The channel of the video being watched, as the address of its page, read off the watch page (a
// video's address does not say whose it is). Empty until the page has it for this video: YouTube
// reuses the elements, so one that still names the last video's channel is not taken.
const OWNER = "ytd-watch-metadata ytd-channel-name a[href], #owner ytd-channel-name a[href], ytd-video-owner-renderer a[href], " +
  "#upload-info a[href], ytm-slim-owner-renderer a[href], .slim-owner-icon-and-title a[href]";
function ownerOf(id) {
  const shown = document.querySelector("ytd-watch-flexy")?.getAttribute("video-id");
  if (shown && shown !== id) return "";
  return document.querySelector(OWNER)?.href || "";
}
let lastId = "", since = 0;
const OWNER_WAIT = 6000; // how long a video waits to learn whose it is, before it is counted

async function check() {
  // Reloading or removing the extension orphans this copy of the script: stop it.
  if (!api.runtime?.id) return clearInterval(timer);
  if (busy) return;
  busy = true;
  try {
    const state = await api.storage.local.get({ ...DEFAULTS, day: "", seen: [], seenLong: [] });
    const today = new Date().toDateString();
    const seen = state.day === today ? state.seen : [];
    const seenLong = state.day === today ? state.seenLong : [];
    document.documentElement.classList.toggle("minclutter-on", shelvesHidden(state));
    noPreviews = previewsOff(state);
    document.documentElement.classList.toggle("minclutter-nopreview", noPreviews);
    document.querySelectorAll("video").forEach(stopPreview);
    filterTopics(activeTopics(state), state);
    await setAutoplay(autoplayOff(state));

    const short = location.pathname.match(/^\/shorts\/([^/]+)/)?.[1];
    const long = location.pathname === "/watch" ? new URLSearchParams(location.search).get("v") : null;
    const id = short || long;
    if (id !== lastId) { lastId = id || ""; since = Date.now(); }
    // A goal's learning resources are neither limited nor counted. With a channel among them, a video
    // waits a moment to be seen to be the channel's.
    if (!id || excepted(state, location.href)) return;
    if (channelsListed(state)) {
      const owner = ownerOf(id);
      if (owner && excepted(state, owner)) return;
      if (!owner && Date.now() - since < OWNER_WAIT) return;
    }
    const watched = short ? seen : seenLong;
    const block = (short ? shortsBlock : longBlock)(state, watched, id);
    if (block) {
      location.replace(`${api.runtime.getURL("blocked.html")}?reason=${block.reason}&until=${block.until.getTime()}#${location.href}`);
      return;
    }
    if (watched.includes(id) || breakUntil(state)) return;
    watched.push(id);
    await api.storage.local.set({ day: today, seen, seenLong });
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
