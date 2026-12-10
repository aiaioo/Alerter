// Keeps the extension's copy of the account's data in step with the server. The
// copy is what the rest of the extension reads, so it works while offline.

const SETTINGS = ["enabled", "allowAutoplay", "gcalSync", "dailyLimit", "longLimit", "groups", "goalLimits", "topicLibrary"];
const SYNCED = [...SETTINGS, "queue", "day", "seen", "seenLong", "breaks", "saves", "gcal"];

// Equal as JSON, whatever order the keys are in: the database reorders them.
function same(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object" || Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every(k => k in b && same(a[k], b[k]));
}

// Each merge takes what both sides last agreed on (or undefined), this
// browser's copy and the server's, and returns what both should now hold.
const MERGE = {
  // Setting by setting: one changed here wins, otherwise the server's.
  settings(base, local, server) {
    const merged = { ...server };
    for (const [key, value] of Object.entries(local)) {
      if (!(key in merged) || (base && !same(value, base[key]))) merged[key] = value;
    }
    return merged;
  },
  // Pages added on either side are kept; pages removed on either side go.
  queue(base = [], local, server = []) {
    const index = items => new Map(items.map(item => [item.url, item]));
    const [was, here, there] = [base, local, server].map(index);
    return [...new Set([...here.keys(), ...there.keys()])]
      .filter(url => !was.has(url) || (here.has(url) && there.has(url)))
      .map(url => !there.has(url) || (here.has(url) && !same(here.get(url), was.get(url))) ? here.get(url) : there.get(url))
      .sort((a, b) => b.added - a.added);
  },
  // Every break taken on either side, for the last two years.
  breaks(base, local, server = []) {
    const all = [...new Set([...server, ...local])].sort((a, b) => a - b);
    return all.filter(start => start > all[all.length - 1] - 730 * 24 * 60 * 60 * 1000);
  },
  // Every save recorded on either side, for the last two years.
  // A save that has a source replaces the same time's bare one.
  saves(base, local, server = []) {
    // Not rules.js's saveTime, which this file may be loaded beside or without.
    const saveTime = save => (typeof save === "number" ? save : save.time);
    const byTime = new Map();
    for (const save of [...server, ...local]) {
      if (typeof save === "object" || !byTime.has(saveTime(save))) byTime.set(saveTime(save), save);
    }
    const all = [...byTime.values()].sort((a, b) => saveTime(a) - saveTime(b));
    return all.filter(save => saveTime(save) > saveTime(all[all.length - 1]) - 730 * 24 * 60 * 60 * 1000);
  },
  // Events seen on either side; for one seen on both, the one seen last.
  gcal(base, local, server = {}) {
    const merged = { ...server };
    for (const [key, event] of Object.entries(local)) {
      if (!merged[key] || event.seen > merged[key].seen) merged[key] = event;
    }
    return merged;
  },
  // The later day's counts; for the same day, every video seen on either side.
  usage(base, local, server) {
    if (!server?.day) return local;
    if (!local.day || Date.parse(server.day) > Date.parse(local.day)) return server;
    if (local.day !== server.day) return local;
    const both = key => [...new Set([...(server[key] || []), ...(local[key] || [])])];
    return { day: local.day, seen: both("seen"), seenLong: both("seenLong") };
  },
};

// How each document is read from and written to the extension's storage.
const pick = (state, keys) => Object.fromEntries(keys.filter(k => k in state).map(k => [k, state[k]]));
const LOCAL = {
  settings: { read: s => pick(s, SETTINGS), write: value => value },
  queue: { read: s => s.queue || [], write: queue => ({ queue }) },
  usage: { read: s => pick(s, ["day", "seen", "seenLong"]), write: value => value },
  breaks: { read: s => s.breaks || [], write: breaks => ({ breaks }) },
  gcal: { read: s => s.gcal || {}, write: gcal => ({ gcal }) },
};
const empty = value => !Object.keys(value).length;

// Saves go up a month at a time, and only the months that have changed. The
// month is in UTC, so that every device files a save under the same one.
const monthOf = save => new Date(typeof save === "number" ? save : save.time).toISOString().slice(0, 7);

async function syncSaves(api, account, docs) {
  const { synced = {}, saves = [] } = await api.storage.local.get(["synced", "saves"]);
  const known = synced.savesByMonth || {};
  const months = new Set([...Object.keys(docs).filter(k => k.startsWith("saves-")).map(k => k.slice(6)), ...saves.map(monthOf)]);
  let stale = false;
  for (const month of months) {
    const key = `saves-${month}`;
    const seen = known[month] || { version: 0, count: 0 };
    // Read just before writing, so that nothing recorded meanwhile is lost.
    const here = (await api.storage.local.get({ saves: [] })).saves.filter(s => monthOf(s) === month);
    const behind = (docs[key]?.version || 0) !== seen.version;
    if (!behind && here.length === seen.count) continue; // nothing new either way
    let server = [], version = seen.version;
    if (behind) {
      const response = await request(account, `/api/data/${key}`);
      if (!response.ok) throw new Error(`Sync failed: ${response.status}`);
      ({ value: server, version } = await response.json());
    }
    const merged = MERGE.saves(undefined, here, server);
    // Merged months replace this month's saves; the rest are kept as they are.
    if (!same(merged, here)) {
      const latest = (await api.storage.local.get({ saves: [] })).saves;
      await api.storage.local.set({ saves: MERGE.saves(undefined, [...latest, ...merged], []) });
    }
    if (!same(merged, server)) {
      const saved = await request(account, `/api/data/${key}`, { method: "PUT", body: JSON.stringify({ value: merged, version }) });
      if (saved.status === 409) {
        stale = true;
        continue;
      }
      if (!saved.ok) throw new Error(`Sync failed: ${saved.status}`);
      version = (await saved.json()).version;
    }
    const all = (await api.storage.local.get({ synced: {} })).synced;
    await api.storage.local.set({ synced: { ...all, savesByMonth: { ...(all.savesByMonth || {}), [month]: { version, count: merged.length } } } });
  }
  return stale;
}

async function request(account, path, options = {}) {
  return fetch(account.base + path, { ...options, credentials: "omit", signal: AbortSignal.timeout(10000),
    headers: { Authorization: `Bearer ${account.token}`, "Content-Type": "application/json" } });
}

// Registers this device with the site, or says it is still there, and keeps the answer: whether this is
// the device that sounds the alarms. Failing to reach the site is not an error here; the last answer stays.
async function heartbeat(api, account) {
  let { deviceId = null } = await api.storage.local.get("deviceId");
  if (!deviceId) await api.storage.local.set({ deviceId: (deviceId = crypto.randomUUID()) });
  const agent = (typeof navigator !== "undefined" && navigator.userAgent) || "";
  const label = `${/Firefox/.test(agent) ? "Firefox" : /Edg\//.test(agent) ? "Edge" : /Chrome/.test(agent) ? "Chrome" : "Browser"} on ${
    /Windows/.test(agent) ? "Windows" : /Mac/.test(agent) ? "Mac" : /Android/.test(agent) ? "Android" : /Linux/.test(agent) ? "Linux" : "a device"}`;
  const reply = await request(account, "/api/devices/heartbeat", { method: "POST", body: JSON.stringify({ id: deviceId, label }) }).catch(() => null);
  if (reply?.ok) {
    const { alerter, devices } = await reply.json();
    await api.storage.local.set({ alerter: { mine: !!alerter, devices, at: Date.now() } });
  }
}

// Only the check-in, which is small: for a device that isn't the one sounding the alarms, to find out
// whether it has become that one. Returns whether it is.
async function beat(api) {
  const { account } = await api.storage.local.get({ account: null });
  if (!account?.token) return false;
  await heartbeat(api, account).catch(() => {});
  return (await api.storage.local.get({ alerter: null })).alerter?.mine === true;
}

async function syncNow(api, tries = 3) {
  const { account } = await api.storage.local.get({ account: null });
  if (!account?.token) return;
  if (tries === 3) await heartbeat(api, account).catch(() => {});
  const response = await request(account, "/api/data?saves=versions");
  // The token no longer works: signing in on the site gives a new one. Until then no alarms sound here.
  if (response.status === 401) {
    await api.storage.local.set({ account: { ...account, token: null } });
    return signedOutOf(api);
  }
  if (!response.ok) throw new Error(`Sync failed: ${response.status}`);
  const docs = await response.json();
  let stale = false;
  for (const [key, { read, write }] of Object.entries(LOCAL)) {
    // Read just before writing, so that nothing changed meanwhile is lost.
    const { synced = {}, ...state } = await api.storage.local.get(null);
    const local = read(state);
    const server = docs[key]?.value;
    const merged = MERGE[key](synced[key], local, server);
    if (!same(merged, local)) await api.storage.local.set(write(merged));
    if (!same(merged, server) && !(server === undefined && empty(merged))) {
      const saved = await request(account, `/api/data/${key}`,
        { method: "PUT", body: JSON.stringify({ value: merged, version: docs[key]?.version || 0 }) });
      if (saved.status === 409) {
        stale = true;
        continue;
      }
      if (!saved.ok) throw new Error(`Sync failed: ${saved.status}`);
    }
    await api.storage.local.set({ synced: { ...(await api.storage.local.get({ synced: {} })).synced, [key]: merged } });
  }
  // Goals are edited only on the site, so they are copied one way.
  if (docs.goals) {
    const goalHours = goalWindows(docs.goals.value);
    const old = await api.storage.local.get({ goalHours: null });
    if (!same(old.goalHours, goalHours)) await api.storage.local.set({ goalHours });
  }
  // The website says which alarms to play. A failure here must not stop the sync, and the last
  // alarms stay.
  await writeInstructions(api, account).catch(console.error);
  if (await syncSaves(api, account, docs)) stale = true;
  await api.storage.local.set({ fullSyncAt: Date.now() });
  if (stale && tries > 1) return syncNow(api, tries - 1);
}

// Signs in to an account. Another account's data is cleared first, so that it
// is not copied across; data from before any sign-in is kept and uploaded.
async function linkAccount(api, { base, token, user }) {
  const owner = `${siteOf(base)} ${user}`;
  const { account } = await api.storage.local.get({ account: null });
  if (account && account.owner !== owner) await api.storage.local.remove([...SYNCED, "goalHours", "synced"]);
  await api.storage.local.set({ account: { base, token, owner } });
}

if (typeof module !== "undefined") module.exports = { same, MERGE, syncSaves };
