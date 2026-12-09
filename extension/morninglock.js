// The morning lock: from waking until the getting-ready steps are over, or until
// "I'm ready for work" is pressed on the site, only the site's own pages open.
// instructions.js saves when (as "locks"); this works out whether it is on now.

// { until (ms), hosts } while the lock is on, else null. "readyAt" is when
// "I'm ready" was last pressed (ms); it ends the lock for that day.
function lockNow(instructions, readyAt, hosts, now = new Date()) {
  const date = keyOf(now), minutes = now.getHours() * 60 + now.getMinutes();
  const lock = (instructions?.locks || []).find(l => l.date === date && l.from <= minutes && minutes < l.until);
  if (!lock || (readyAt && new Date(readyAt).toDateString() === now.toDateString())) return null;
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return { until: midnight.getTime() + lock.until * 60000, hosts };
}

// Brings the stored lock in step with the clock; true if it changed.
async function refreshLock(api, now = new Date()) {
  const { instructions = null, readyAt = null, account = null, morningLock = null } =
    await api.storage.local.get(["instructions", "readyAt", "account", "morningLock"]);
  const hosts = account?.base ? [new URL(account.base).hostname] : [];
  const next = lockNow(instructions, readyAt, hosts, now);
  if (same(next, morningLock)) return false;
  if (next) await api.storage.local.set({ morningLock: next });
  else await api.storage.local.remove("morningLock");
  return true;
}

if (typeof module !== "undefined") module.exports = { lockNow };
