// The morning lock: from waking until the getting-ready steps are over, only the
// site's own pages open.
// instructions.js saves when (as "locks"); this works out whether it is on now.

// { until (ms), hosts } while the lock is on, else null.
function lockNow(instructions, hosts, now = new Date()) {
  const date = localDateKey(now), minutes = now.getHours() * 60 + now.getMinutes();
  const lock = (instructions?.locks || []).find(l => l.date === date && l.from <= minutes && minutes < l.until);
  if (!lock) return null;
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return { until: midnight.getTime() + lock.until * 60000, hosts };
}

// Brings the stored lock in step with the clock; true if it changed.
async function refreshLock(api, now = new Date()) {
  const { instructions = null, account = null, morningLock = null } =
    await api.storage.local.get(["instructions", "account", "morningLock"]);
  const hosts = account?.base ? [new URL(account.base).hostname] : [];
  const next = lockNow(instructions, hosts, now);
  if (same(next, morningLock)) return false;
  if (next) await api.storage.local.set({ morningLock: next });
  else await api.storage.local.remove("morningLock");
  return true;
}

if (typeof module !== "undefined") module.exports = { lockNow };
