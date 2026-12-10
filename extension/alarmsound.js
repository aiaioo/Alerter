// Sounds the alarms of the daily routine from the browser, whatever pages are
// open: the day's alarms are those instructions.js saved. Each sounds once, up
// to a few minutes after its time. Needs the "alarmsInBrowser" setting (on unless
// switched off in the popup), which alerter.py reads from the instructions file.
// No notifications are sent. An alarm set to repeat sounds again every 30 seconds,
// for 10 minutes at most, until "Yes, I heard the alarm." is pressed in the popup or on the Shepherd page; the
// icon shows "!" meanwhile.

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

// Whether a repeating alarm that began at "started" (ms) should sound again.
const ringsAgain = (started, now = Date.now()) => now - started < REPEAT.cap * 1000;

async function makeSound(api, alarm) {
  if (typeof document !== "undefined") return playSound(alarm.sound, alarm.text); // Firefox: the background page plays it
  if (alarm.sound === "voice" && api.tts) return api.tts.speak(alarm.text);
  if (!api.offscreen) return;
  if (!(await api.runtime.getContexts?.({ contextTypes: ["OFFSCREEN_DOCUMENT"] }))?.length) {
    await api.offscreen.createDocument({ url: "offscreen.html", reasons: ["AUDIO_PLAYBACK"], justification: "Sounds the alarms you set up" });
  }
  await api.runtime.sendMessage({ type: "play-alarm", sound: alarm.sound, text: alarm.text });
}

async function startRinging(api, alarm) {
  await api.storage.local.set({ ringing: { ...alarm, started: Date.now() } });
  api.alarms.create("ring", { delayInMinutes: REPEAT.every / 60, periodInMinutes: REPEAT.every / 60 });
  api.action.setBadgeText({ text: "!" });
  api.action.setBadgeBackgroundColor?.({ color: "#c00" });
}

async function stopRinging(api) {
  await api.storage.local.remove("ringing");
  api.alarms.clear("ring");
  api.action.setBadgeText({ text: "" });
  if (typeof document === "undefined") api.tts?.stop();
  else globalThis.speechSynthesis?.cancel();
}

// On each tick of the "ring" alarm: sounds the alarm again, or ends it.
async function ringAgain(api) {
  const { ringing } = await api.storage.local.get("ringing");
  if (!ringing) return stopRinging(api);
  if (!ringsAgain(ringing.started)) return stopRinging(api);
  await makeSound(api, ringing).catch(console.error);
}

// Opens, or brings forward, the site's Shepherd page, which shows the morning's clock.
async function showShepherd(api) {
  const { account = null } = await api.storage.local.get("account");
  if (!account?.base) return;
  const [open] = await api.tabs.query({ url: `${account.base}/shepherd/*` });
  if (open) {
    await api.tabs.update(open.id, { active: true });
    await api.windows?.update(open.windowId, { focused: true });
  } else {
    await api.tabs.create({ url: `${account.base}/shepherd/` });
  }
}

async function playInBrowser(api, alarm) {
  await makeSound(api, alarm);
  await showShepherd(api).catch(console.error);
  if (alarm.repeat) await startRinging(api, alarm);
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

if (typeof module !== "undefined") module.exports = { alarmsDue, ringsAgain };
