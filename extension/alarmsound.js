// Sounds the alarms of the daily routine from the browser, whatever pages are
// open: the day's alarms are those instructions.js saved. Each sounds once, up
// to a few minutes after its time. Needs the "alarmsInBrowser" setting (on unless
// switched off in the popup), which alerter.py reads from the instructions file.

const ALARM_GRACE = 3; // minutes
const ALARM_STATE_DAYS = 2;

// Today's alarms that are due now and have not sounded, marked as sounded.
function alarmsDue(instructions, sounded, now = new Date()) {
  const date = keyOf(now), minutes = now.getHours() * 60 + now.getMinutes();
  const due = (instructions?.alarms || []).filter(a => a.date === date && a.at <= minutes && minutes < a.at + ALARM_GRACE && !sounded[`${date}|${a.id}`]);
  const cutoff = keyOf(new Date(now.getTime() - ALARM_STATE_DAYS * 86400000));
  const kept = Object.fromEntries(Object.entries(sounded).filter(([key]) => key.slice(0, 10) >= cutoff));
  for (const a of due) kept[`${date}|${a.id}`] = now.toISOString();
  return { due, sounded: kept };
}

async function playInBrowser(api, alarm) {
  api.notifications?.create(`alarm-${alarm.date}-${alarm.id}`, { type: "basic", iconUrl: api.runtime.getURL("icons/icon128.png"),
    title: "Goal Shepherd", message: alarm.text, requireInteraction: true });
  if (typeof document !== "undefined") return playSound(alarm.sound, alarm.text); // Firefox: the background page plays it
  if (alarm.sound === "voice" && api.tts) return api.tts.speak(alarm.text);
  if (!api.offscreen) return;
  if (!(await api.runtime.getContexts?.({ contextTypes: ["OFFSCREEN_DOCUMENT"] }))?.length) {
    await api.offscreen.createDocument({ url: "offscreen.html", reasons: ["AUDIO_PLAYBACK"], justification: "Sounds the alarms you set up" });
  }
  await api.runtime.sendMessage({ type: "play-alarm", sound: alarm.sound, text: alarm.text });
}

async function soundDueAlarms(api, now = new Date()) {
  const { alarmsInBrowser = true, instructions = null, soundedAlarms = {} } =
    await api.storage.local.get(["alarmsInBrowser", "instructions", "soundedAlarms"]);
  if (!alarmsInBrowser || !instructions) return;
  const { due, sounded } = alarmsDue(instructions, soundedAlarms, now);
  if (!due.length) return;
  // Marked first, so that a slow sound can't be repeated by the next minute's check.
  await api.storage.local.set({ soundedAlarms: sounded });
  for (const alarm of due) await playInBrowser(api, alarm).catch(console.error);
}

if (typeof module !== "undefined") module.exports = { alarmsDue };
