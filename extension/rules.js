// Shared logic: settings, schedule and the daily Shorts count.
const DEFAULTS = { enabled: true, dailyLimit: 10, windows: [] };

// A window is {days: [0-6, Sunday = 0], start: "HH:MM", end: "HH:MM"}.
// end <= start means it runs past midnight. Returns the Date the active
// window ends, or null if none is active. No windows means always active.
function activeUntil(windows, now = new Date()) {
  if (!windows.length) return at(now, 1, "00:00");
  let until = null;
  for (const w of windows) {
    for (const offset of [-1, 0]) {
      const start = at(now, offset, w.start);
      const end = at(now, offset + (w.end <= w.start ? 1 : 0), w.end);
      if (w.days.includes(start.getDay()) && now >= start && now < end && (!until || end > until)) {
        until = end;
      }
    }
  }
  return until;
}

function at(now, dayOffset, hhmm) {
  const [h, m] = hhmm.split(":").map(Number);
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + dayOffset, h, m);
}

function cleanSettings(s) {
  const time = /^([01]\d|2[0-3]):[0-5]\d$/;
  const limit = Math.floor(Number(s && s.dailyLimit));
  return {
    dailyLimit: limit >= 0 ? limit : DEFAULTS.dailyLimit,
    windows: (Array.isArray(s && s.windows) ? s.windows : [])
      .filter(w => w && Array.isArray(w.days) && time.test(w.start) && time.test(w.end))
      .map(w => ({ days: w.days.filter(d => [0, 1, 2, 3, 4, 5, 6].includes(d)), start: w.start, end: w.end })),
  };
}

if (typeof module !== "undefined") module.exports = { activeUntil, cleanSettings };
