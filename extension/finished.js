// Marks a queued page as done: a video once it is nearly over, anything else once
// its end has been on screen after some time spent on the page.
// Runs on every site, beside other scripts, so its names are kept to itself.
(() => {
  // What makes two addresses the same page to watch or read: a YouTube video's ID,
  // otherwise the address without "www.", the fragment or tracking parameters.
  function pageKey(url) {
    const { hostname, pathname, searchParams } = new URL(url);
    const host = hostname.replace(/^(www|m)\./, "");
    const video = host === "youtu.be" ? pathname.slice(1)
      : host === "youtube.com" && (searchParams.get("v") || pathname.match(/^\/shorts\/([^/]+)/)?.[1]);
    if (video) return `youtube ${video}`;
    for (const name of [...searchParams.keys()]) if (/^(utm_|fbclid$|gclid$)/.test(name)) searchParams.delete(name);
    return `${host}${pathname.replace(/\/$/, "")}?${searchParams}`;
  }

  const api = globalThis.browser || globalThis.chrome;
  const READ_SECONDS = 30;
  let page = "";
  let seconds = 0;
  let timer;

  function finished() {
    const youtube = pageKey(location.href).startsWith("youtube ");
    // The largest video on the page, if it is long enough to be the point of it.
    const [video] = [...document.querySelectorAll("video")]
      .filter(v => youtube || v.duration > 60)
      .sort((a, b) => b.clientWidth - a.clientWidth);
    // A video that has been started decides it, even once paused or over.
    if (youtube || video?.currentTime > 0) {
      // An advertisement plays in the same element, so it doesn't count.
      return !!video && !document.querySelector(".ad-showing") && video.currentTime >= 0.9 * video.duration;
    }
    const { scrollHeight } = document.documentElement;
    return seconds >= READ_SECONDS && scrollY + innerHeight >= 0.9 * scrollHeight;
  }

  async function check() {
    // Reloading or removing the extension orphans this copy of the script: stop it.
    if (!api.runtime?.id) return clearInterval(timer);
    // Some sites change pages without reloading.
    const key = pageKey(location.href);
    if (key !== page) [page, seconds] = [key, 0];
    if (document.visibilityState === "visible") seconds++;
    const { queue } = await api.storage.local.get({ queue: [] });
    const waiting = item => !item.done && pageKey(item.url) === key;
    if (!queue.some(waiting) || !finished()) return;
    await api.storage.local.set({ queue: queue.map(item => waiting(item) ? { ...item, done: Date.now() } : item) });
  }

  if (typeof module !== "undefined") module.exports = { pageKey };
  else timer = setInterval(check, 1000);
})();
