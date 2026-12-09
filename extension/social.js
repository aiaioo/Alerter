// Applies the video limits on social sites: no videos, Reels included, during
// restricted hours, and the daily Shorts and long video budgets, which are
// shared with YouTube. A video over its limit is paused.
const api = globalThis.browser || globalThis.chrome;
let state = null;
let busy = false;

// One post in a feed. These sites have no titles, so topics are matched against
// all of a post's text.
const POSTS = /instagram/.test(location.hostname) ? "article"
  : /facebook/.test(location.hostname) ? "div[aria-posinset]"
  : 'article[data-testid="tweet"]';
const OFFTOPIC = "minclutter-offtopic";

// Runs on every check because posts load late and elements are reused.
function filterTopics(topics) {
  for (const post of document.querySelectorAll(POSTS)) {
    const text = post.textContent.trim();
    const hide = !!text && !allowed(text, topics);
    post.classList.toggle(OFFTOPIC, hide);
    if (hide) post.style.setProperty("display", "none", "important");
    else post.style.removeProperty("display");
  }
}

const isReel = () => /^\/reels?\//.test(location.pathname);

// Addresses of streamed videos change on each visit, so the preview image is
// preferred. Queries are left out: they hold expiring signatures.
function videoId(video) {
  const source = video.poster || video.currentSrc;
  if (!source) return "";
  return source.startsWith("blob:") ? source : new URL(source, location.href).pathname;
}

function stop(video) {
  // A live camera stream is a call, not something to watch: leave it alone.
  if (!state || excepted(state, location.href) || video.tagName !== "VIDEO" || video.srcObject) return;
  // A hidden post must not go on playing out of sight.
  if (video.closest(`.${OFFTOPIC}`)) return video.pause();
  const id = videoId(video);
  if (id && videoBlocked(state, isShort(video.duration, isReel()), id)) video.pause();
}
// "play" doesn't bubble, so it is caught on the way down.
for (const type of ["play", "playing"]) document.addEventListener(type, event => stop(event.target), true);

// Counts a video once it plays with sound; muted autoplay in a feed is free.
function count(video) {
  if (video.paused || video.muted || !video.volume || video.srcObject) return false;
  // The length decides which budget, so wait until it is known.
  const id = videoId(video);
  if (!id || Number.isNaN(video.duration)) return false;
  const watched = isShort(video.duration, isReel()) ? state.seen : state.seenLong;
  if (watched.includes(id)) return false;
  watched.push(id);
  return true;
}

async function check() {
  // Reloading or removing the extension orphans this copy of the script: stop it.
  if (!api.runtime?.id) {
    state = null;
    return clearInterval(timer);
  }
  if (busy) return;
  busy = true;
  try {
    const stored = await api.storage.local.get({ ...DEFAULTS, day: "", seen: [], seenLong: [] });
    const today = new Date().toDateString();
    if (stored.day !== today) Object.assign(stored, { day: today, seen: [], seenLong: [] });
    state = stored;
    // A goal's learning resources are neither limited nor counted.
    const learning = excepted(state, location.href);
    filterTopics(learning ? [] : activeTopics(state));
    let counted = false;
    for (const video of document.querySelectorAll("video")) {
      stop(video);
      if (!learning && restricting(state) && count(video)) counted = true;
    }
    if (counted) await api.storage.local.set({ day: today, seen: state.seen, seenLong: state.seenLong });
  } catch (error) {
    if (api.runtime?.id) throw error;
  } finally {
    busy = false;
  }
}

const timer = setInterval(check, 500);
check();
