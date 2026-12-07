// Shared logic: settings, schedule and the daily Shorts count.
const DEFAULTS = { enabled: true, dailyLimit: 10, windows: [], topics: [] };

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
    topics: (Array.isArray(s && s.topics) ? s.topics : [])
      .filter(t => t && typeof t.name === "string" && Array.isArray(t.phrases))
      .map(t => ({ name: t.name.trim(), phrases: t.phrases.filter(p => typeof p === "string" && words(p)).map(p => p.trim()) }))
      .filter(t => t.name || t.phrases.length),
  };
}

// Lower-cased words separated by single spaces, so punctuation doesn't matter.
function words(text) {
  return (text.toLowerCase().match(/[\p{L}\p{M}\p{N}+#]+/gu) || []).join(" ");
}

// True if the title mentions any topic name or keyphrase as whole words
// ("AI" does not match "rain"). With no topics, everything is allowed.
function onTopic(title, topics) {
  const phrases = topics.flatMap(t => [t.name, ...t.phrases]).map(words).filter(Boolean);
  const haystack = ` ${words(title)} `;
  return !phrases.length || phrases.some(p => haystack.includes(` ${p} `));
}

if (typeof module !== "undefined") module.exports = { activeUntil, cleanSettings, onTopic, words };
