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
if (params.get("reason") === "morning") {
  document.getElementById("heading").textContent = "Get ready for work first";
  document.getElementById("lead").textContent = "Other sites open again when you are ready, or in";
  const back = document.getElementById("back");
  back.textContent = "Go to Shepherds";
  back.href = "https://goalshepherd.com/shepherds/";
  (globalThis.browser || globalThis.chrome).storage.local.get(["account", "siteOrigin"])
    .then(({ account, siteOrigin }) => { const base = siteOrigin || account?.base; if (base) back.href = `${base}/shepherds/`; }).catch(() => {});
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

function showSaved() {
  later.disabled = true;
  later.textContent = "Saved to your queue";
}

// A video counts as saved even if its address differs, say by a start time.
const videoOf = url => videoKeys(url).find(key => key.startsWith("v:"));

// The button appears only once the queue has been checked, so it never changes
// from "Save for later" in front of the user.
async function offer() {
  if (!/^https?:\/\//.test(blocked)) return;
  const { queue } = await api.storage.local.get({ queue: [] });
  const video = videoOf(blocked);
  if (queue.some(item => item.url === blocked || (video && videoOf(item.url) === video))) showSaved();
  later.hidden = false;
}
later.hidden = true;
offer();
later.onclick = async () => {
  later.disabled = true;
  const title = await titleOf(blocked);
  const { queue } = await api.storage.local.get({ queue: [] });
  await api.storage.local.set({ queue: addToQueue(queue, [{ url: blocked, title }]) });
  showSaved();
};

// Every time this page opens, something that would have interrupted was stopped.
(async () => {
  const { saves } = await api.storage.local.get({ saves: [] });
  let site = params.get("site") || "";
  try { site = new URL(blocked).hostname.replace(/^(www|m)\./, ""); } catch {}
  const next = addSave(saves, { reason: params.get("reason") || "", site });
  if (next) await api.storage.local.set({ saves: next });
})();

// The blocked address, to click or copy, and a break to view it now.
const wanted = /^https?:\/\//.test(blocked) ? blocked : "";
if (wanted) {
  const link = document.getElementById("url");
  link.href = wanted;
  link.textContent = wanted;
  document.getElementById("where").hidden = false;
  const copy = document.getElementById("copy");
  copy.onclick = async () => {
    try { await navigator.clipboard.writeText(wanted); } catch {
      const area = Object.assign(document.createElement("textarea"), { value: wanted });
      document.body.append(area); area.select(); document.execCommand("copy"); area.remove();
    }
    copy.textContent = "Copied";
    setTimeout(() => { copy.textContent = "Copy link"; }, 2000);
  };
}

const pause = document.getElementById("pause");
async function showBreaks() {
  const state = await api.storage.local.get(DEFAULTS);
  const today = (state.breaks || []).filter(start => new Date(start).toDateString() === new Date().toDateString()).length;
  const info = document.getElementById("breaks");
  info.textContent = `${today} of ${state.breaksPerDay} breaks taken today.`;
  info.hidden = false;
  // The morning lock is not a restriction a break can lift.
  pause.hidden = !wanted || params.get("reason") === "morning" || !!breakUntil(state) || today >= state.breaksPerDay;
}
showBreaks();
pause.onclick = async () => {
  pause.disabled = true;
  const { breaks } = await api.storage.local.get({ breaks: [] });
  const { breaksPerDay } = await api.storage.local.get({ breaksPerDay: DEFAULTS.breaksPerDay });
  const next = startBreak(breaks, new Date(), breaksPerDay);
  if (next) await api.storage.local.set({ breaks: next });
  // Give the background page a moment to lift the blocking rules.
  setTimeout(() => location.replace(wanted), 600);
};

// What was blocked, as its own page describes it: title, summary and picture.
// Cookies are left out, so this sees what a signed-out visitor would.
(async () => {
  if (!wanted) return;
  let found = { image: "", title: "", description: "" };
  try {
    const response = await fetch(wanted, { credentials: "omit", signal: AbortSignal.timeout(8000) });
    if (response.ok && response.headers.get("content-type")?.includes("text/html")) {
      found = pagePreview((await response.text()).slice(0, 300000), response.url);
    }
  } catch {}
  if (!found.image && /^https:\/\/(www|m)\.youtube\.com\//.test(wanted)) {
    try {
      const o = await (await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(wanted)}`)).json();
      found = { ...found, image: o.thumbnail_url || "", title: found.title || o.title || "" };
    } catch {}
  }
  if (!found.title && !found.description && !found.image) return;
  document.getElementById("ctitle").textContent = found.title || new URL(wanted).hostname;
  document.getElementById("csummary").textContent = found.description.slice(0, 300);
  if (found.image) {
    const thumb = document.getElementById("thumb");
    thumb.onerror = () => { thumb.hidden = true; };
    thumb.src = found.image;
    thumb.hidden = false;
  }
  document.getElementById("card").hidden = false;
})();
