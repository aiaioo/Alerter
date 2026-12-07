// Keeps the browser's blocking rules in step with the settings and the clock.
// Chrome runs this as a service worker; Firefox loads rules.js from the manifest.
if (typeof importScripts === "function") importScripts("rules.js");
const api = globalThis.browser || globalThis.chrome;

async function update() {
  const addRules = blockingRules(await api.storage.local.get(DEFAULTS), new Date(), api.runtime.getURL(""));
  const old = await api.declarativeNetRequest.getDynamicRules();
  await api.declarativeNetRequest.updateDynamicRules({ removeRuleIds: old.map(rule => rule.id), addRules });
}

// One update at a time, so two of them can't both try to add the rule.
let queue = Promise.resolve();
const schedule = () => (queue = queue.then(update).catch(console.error));

// Backs up the rules above, which only see network requests: a page served from
// a site's own cache or preloaded by the browser can get past them.
api.tabs.onUpdated.addListener(async (tabId, change, tab) => {
  const url = change.url || (change.status === "loading" && tab.url);
  if (!url) return;
  const path = blockedPath(url, await api.storage.local.get(DEFAULTS));
  if (path) await api.tabs.update(tabId, { url: api.runtime.getURL(path) });
});

api.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg?.type !== "history") return;
  const monthAgo = Date.now() - 30 * 24 * 60 * 60 * 1000;
  api.history.search({ text: "", startTime: monthAgo, maxResults: 5000 })
    .then(items => reply(items.map(({ url, visitCount }) => ({ url, visitCount }))), () => reply([]));
  return true; // the reply is sent asynchronously
});

api.storage.onChanged.addListener(changes => {
  if (changes.enabled || changes.groups) schedule();
});
api.alarms.onAlarm.addListener(schedule);
api.alarms.create("hours", { periodInMinutes: 1 });
schedule();
// Registering these wakes the script when the browser starts or the extension updates.
api.runtime.onStartup.addListener(schedule);
api.runtime.onInstalled.addListener(schedule);
