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
    : breakUntil(s) ? `On a break until ${breakUntil(s).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.`
    : hoursUntil(s) ? "Restricted hours: no Shorts, or videos on Facebook, Instagram and X."
    : "";
}

// Whether no alarms sound from here, because the account is signed out.
const outBox = document.getElementById("signedout");
const showSignedOut = async () => { outBox.hidden = (await api.storage.local.get({ alarmsStatus: "ok" })).alarmsStatus !== "signedout"; };
showSignedOut();
api.storage.onChanged.addListener(changes => { if (changes.alarmsStatus) showSignedOut(); });

// A repeating alarm that is ringing is turned off here.
const ringingBox = document.getElementById("ringing");
const showRinging = async () => { ringingBox.hidden = !(await api.storage.local.get("ringing")).ringing; };
showRinging();
api.storage.onChanged.addListener(changes => { if (changes.ringing) showRinging(); });
document.getElementById("stop-alarm").onclick = () => api.runtime.sendMessage({ type: "heard" });

const alarmBox = document.getElementById("alarms");
api.storage.local.get({ alarmsInBrowser: true }).then(s => { alarmBox.checked = s.alarmsInBrowser; });
alarmBox.addEventListener("change", () => api.storage.local.set({ alarmsInBrowser: alarmBox.checked }));

// Keeping the address and times of the tab in front, on this device (tabtime.js).
const trackBox = document.getElementById("track");
api.storage.local.get({ trackTabs: true, tabLog: [] }).then(s => {
  trackBox.checked = s.trackTabs;
  document.getElementById("tracked").hidden = !s.tabLog.length;
});
trackBox.addEventListener("change", () => api.storage.local.set({ trackTabs: trackBox.checked }));
document.getElementById("clear-tabs").onclick = async () => {
  await api.storage.local.set({ tabLog: [] });
  document.getElementById("tracked").hidden = true;
  document.getElementById("saved").textContent = "Tab history cleared.";
};

box.addEventListener("change", async () => {
  await api.storage.local.set({ enabled: box.checked });
  render();
});
render();

// Moving tabs into the queue. Pinned tabs, browser pages and Goal Shepherd's own
// pages are left alone.
const saveable = tab => /^https?:\/\//.test(tab.url || "") && !tab.pinned &&
  !/^https?:\/\/(localhost|(www\.)?(minclutter\.com|goalshepherd\.(com|in)))([:/]|$)/.test(tab.url);

async function queueTabs(query, close) {
  const open = await api.tabs.query({ currentWindow: true });
  const tabs = (await api.tabs.query(query)).filter(saveable);
  const { queue } = await api.storage.local.get({ queue: [] });
  // Saved before anything is closed, so a failure can't lose a tab.
  await api.storage.local.set({ queue: addToQueue(queue, tabs) });
  document.getElementById("saved").textContent =
    tabs.length ? `Saved ${tabs.length} to your queue.` : "Nothing here to save.";
  if (!close || !tabs.length) return;
  // Keep the window open if every tab in it is about to go.
  if (open.length === tabs.length) await api.tabs.create({ active: false });
  await api.tabs.remove(tabs.map(tab => tab.id));
}

// Shows when the current tab is already in the queue, so it needn't be saved again.
async function showTabState() {
  const [tab] = await api.tabs.query({ active: true, currentWindow: true });
  const { queue } = await api.storage.local.get({ queue: [] });
  const saved = queue.some(item => item.url === tab?.url);
  const button = document.getElementById("save-tab");
  button.classList.toggle("done", saved);
  button.disabled = saved;
  button.textContent = saved ? "✓ This tab is in your queue" : "Save this tab for later";
}

document.getElementById("save-tab").onclick = async () => {
  await queueTabs({ active: true, currentWindow: true }, false);
  await showTabState();
};
showTabState();
document.getElementById("save-all").onclick = () => queueTabs({ currentWindow: true }, true);
