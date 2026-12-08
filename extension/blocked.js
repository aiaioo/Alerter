const params = new URLSearchParams(location.search);
const until = Number(params.get("until"));
if (params.get("reason") === "site") {
  document.getElementById("heading").textContent = `${params.get("site")} is not allowed during restricted hours`;
  document.getElementById("lead").textContent = "Restricted hours end in";
  document.getElementById("back").hidden = true;
}
if (params.get("reason") === "only") {
  let host = "This site";
  try { host = new URL(location.hash.slice(1)).hostname; } catch {}
  document.getElementById("heading").textContent = `${host} is not one of your allowed sites`;
  document.getElementById("lead").textContent = "Restricted hours end in";
  document.getElementById("back").hidden = true;
}
if (params.get("reason") === "long") {
  document.getElementById("heading").textContent = "Your long video budget is used up";
}
if (params.get("reason") === "hours") {
  document.getElementById("heading").textContent = "Shorts are not allowed during restricted hours";
  document.getElementById("lead").textContent = "Restricted hours end in";
}
function tick() {
  const s = Math.max(0, Math.ceil((until - Date.now()) / 1000));
  document.getElementById("timer").textContent =
    [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60].map(n => String(n).padStart(2, "0")).join(":");
}
setInterval(tick, 1000);
tick();

// Offer to queue whatever was blocked.
const api = globalThis.browser || globalThis.chrome;
const blocked = location.hash.slice(1);
const later = document.getElementById("later");

// YouTube gives a video's title without opening it; other pages go by address.
async function titleOf(url) {
  if (!/^https:\/\/(www|m)\.youtube\.com\//.test(url)) return url;
  try {
    const response = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(url)}`);
    return (await response.json()).title;
  } catch {
    return url;
  }
}

later.hidden = !/^https?:\/\//.test(blocked);
later.onclick = async () => {
  later.disabled = true;
  const title = await titleOf(blocked);
  const { queue } = await api.storage.local.get({ queue: [] });
  await api.storage.local.set({ queue: addToQueue(queue, [{ url: blocked, title }]) });
  later.textContent = "Saved to your queue";
};
