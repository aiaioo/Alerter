// Sounds the alarms of the daily routine from the browser, whatever pages are
// open: the day's alarms are those instructions.js saved. Each sounds once, up
// to a few minutes after its time. Needs the "alarmsInBrowser" setting (on unless
// switched off in the popup).
// No notifications are sent. An alarm set to repeat sounds again every 30 seconds,
// for 10 minutes at most, until "I heard you" is pressed in the popup shown on the page you are on; the
// icon shows "!" meanwhile.

const ALARM_GRACE = 3; // minutes
const ALARM_STATE_DAYS = 2;

// Today's alarms that are due now and have not sounded, marked as sounded.
function alarmsDue(instructions, sounded, now = new Date()) {
  const date = localDateKey(now), minutes = now.getHours() * 60 + now.getMinutes();
  const due = (instructions?.alarms || []).filter(a => a.date === date && a.at <= minutes && minutes < a.at + ALARM_GRACE && !sounded[`${date}|${a.id}`]);
  const cutoff = localDateKey(new Date(now.getTime() - ALARM_STATE_DAYS * 86400000));
  const kept = Object.fromEntries(Object.entries(sounded).filter(([key]) => key.slice(0, 10) >= cutoff));
  for (const a of due) kept[`${date}|${a.id}`] = now.toISOString();
  return { due, sounded: kept };
}

// Whether a repeating alarm that began at "started" (ms) should sound again.
const ringsAgain = (started, now = Date.now()) => now - started < REPEAT.cap * 1000;

// The voice the user chose, by name, or "" for the best there is.
async function chosenVoice(api) {
  const { instructions = null } = await api.storage.local.get("instructions");
  return instructions?.voice || "";
}

// How loud the tones are, 10 to 100, as the website set it.
async function chosenVolume(api) {
  const { instructions = null } = await api.storage.local.get("instructions");
  return instructions?.volume ?? DEFAULT_VOLUME;
}

async function openOffscreen(api) {
  if (!api.offscreen) throw new Error("Nowhere to play");
  if (!(await api.runtime.getContexts?.({ contextTypes: ["OFFSCREEN_DOCUMENT"] }))?.length) {
    await api.offscreen.createDocument({ url: "offscreen.html", reasons: ["AUDIO_PLAYBACK"], justification: "Sounds the alarms you set up" });
  }
}

async function makeSound(api, alarm) {
  const voice = alarm.sound === "voice" ? await chosenVoice(api) : "";
  if (typeof document !== "undefined") return playSound(alarm.sound, alarm.text, voice, alarm.style, alarm.minutes, await chosenVolume(api)); // Firefox: the background page plays it
  if (alarm.sound === "voice" && api.tts) {
    // The best voice the browser has, unless the user chose one.
    const voices = ((await api.tts.getVoices?.()) || []).map(v => ({ name: v.voiceName, lang: v.lang || "", local: !v.remote }));
    const chosen = pickVoice(voices, voice, api.i18n?.getUILanguage?.() || "en", alarm.style === "gentle");
    return api.tts.speak(alarm.text, { ...(chosen ? { voiceName: chosen.name } : {}), ...(SPEECH_STYLES[alarm.style] || {}) });
  }
  if (!api.offscreen) return;
  await openOffscreen(api);
  await api.runtime.sendMessage({ type: "play-alarm", sound: alarm.sound, text: alarm.text, style: alarm.style, minutes: alarm.minutes, volume: await chosenVolume(api) });
}

async function startRinging(api, alarm) {
  await api.storage.local.set({ ringing: { ...alarm, started: Date.now() } });
  api.alarms.create("ring", { delayInMinutes: REPEAT.every / 60, periodInMinutes: REPEAT.every / 60 });
  api.action.setBadgeText({ text: "!" });
  api.action.setBadgeBackgroundColor?.({ color: "#c00" });
}

// The icon says when the account is signed out, so that no alarms sound from here, unless an alarm
// is ringing ("!").
async function showAccountBadge(api) {
  const { alarmsStatus = "ok", ringing = null } = await api.storage.local.get(["alarmsStatus", "ringing"]);
  if (ringing) return;
  const out = alarmsStatus === "signedout";
  api.action.setBadgeText({ text: out ? "×" : "" });
  if (out) api.action.setBadgeBackgroundColor?.({ color: "#d9822b" });
  api.action.setTitle?.({ title: out ? "Goal Shepherd: signed out, so no alarms sound from here. Sign in at goalshepherd.com." : "" });
}

async function stopRinging(api) {
  await api.storage.local.remove("ringing");
  api.alarms.clear("ring");
  await showAccountBadge(api);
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

// The popup shown on every page while an alarm is heard-less: "alarmPopup" is
// { lines: [what the alarms said], at (ms) }. alarmpopup.js draws it on each web page;
// on a page it can't reach (the new-tab page, browser pages), a small window of
// alarm.html is opened instead. "I heard you" removes it, and the alarm stops.
// A new popup closes the one before: only the latest alarm is shown.

// The popup after an alarm says something: that alarm's line, in place of the earlier ones.
// What the earlier ones carried is kept, as they are still unanswered.
// "ids" are the alarms' names, for telling the site they were heard.
// "after" is what is said once it is heard.
// "defer" is "wake" or "sleep" if the alarm can be put off 30 minutes; "delay" is "goal" if the next goal can be started 30 minutes later.
function withLine(popup, text, now = Date.now(), id = null, after = null, defer = null, delay = null) {
  const fresh = popup && now - popup.at < REPEAT.cap * 1000;
  const old = fresh ? popup : { ids: [], after: [] };
  const deferring = defer || old.defer, delaying = delay || old.delay;
  return { lines: [text], ids: [...(old.ids || []), ...(id ? [id] : [])],
    after: [...(old.after || []), ...(after ? [after] : [])], ...(deferring ? { defer: deferring } : {}), ...(delaying ? { delay: delaying } : {}), at: now };
}

async function showPopup(api, alarm) {
  const { alarmPopup = null } = await api.storage.local.get("alarmPopup");
  await api.storage.local.set({ alarmPopup: withLine(alarmPopup, alarm.text, Date.now(), alarm.hid, alarm.afterHeard, alarm.defer, alarm.delay) });
  const [tab] = await api.tabs.query({ active: true, lastFocusedWindow: true });
  // Earlier popup windows close themselves (see alarm.js). With none open, no one answers.
  await api.runtime?.sendMessage({ type: "close-alarm-windows" })?.catch(() => {});
  // Web pages show it themselves; anywhere else a window does.
  if (/^https?:/.test(tab?.url || "")) return;
  await api.windows.create({ url: api.runtime.getURL("alarm.html"), type: "popup", width: 440, height: 300, focused: true });
}

// "I heard you" pressed here removes the popup and the ringing state (the sound and the
// repeating follow), and says what the alarms say once heard. Heard on another device, it
// only stops (see syncHeard).
async function heardHere(api) {
  const { alarmPopup = null, ringing = null } = await api.storage.local.get(["alarmPopup", "ringing"]);
  const after = [...new Set([...(alarmPopup?.after || []), ...(ringing?.afterHeard ? [ringing.afterHeard] : [])])];
  const now = new Date(), pad = n => String(n).padStart(2, "0");
  const ids = [...new Set([...(alarmPopup?.ids || []), ...(ringing?.hid ? [ringing.hid] : [])])];
  await tellHeard(api, ids, `${pad(now.getHours())}:${pad(now.getMinutes())}`);
  await api.storage.local.remove(["alarmPopup", "ringing"]);
  // After the sound has been stopped, which the removal does.
  if (after.length) {
    await new Promise(done => setTimeout(done, 400));
    await makeSound(api, { sound: "voice", text: after.join(" ") }).catch(console.error);
  }
}

// "Defer 30 minutes" pressed in a popup: the alarm stops, as if heard, but without saying what is said
// once heard, and the site puts waking up, or going to bed, 30 minutes later. The site is not told
// the alarm was heard at a time, since the user was not up. The alarms are fetched afresh at once.
async function deferHere(api, now = new Date()) {
  const { alarmPopup = null, ringing = null } = await api.storage.local.get(["alarmPopup", "ringing"]);
  const kind = ringing?.defer || alarmPopup?.defer;
  await api.storage.local.remove(["alarmPopup", "ringing"]);
  if (!kind) return;
  const pad = n => String(n).padStart(2, "0");
  await siteRequest(api, "/api/defer", { method: "POST",
    body: JSON.stringify({ kind, date: localDateKey(now), time: `${pad(now.getHours())}:${pad(now.getMinutes())}` }) });
  return true;
}

// "Delay next goal" pressed in a popup: the alarm stops, as if heard, and the site starts the next goal 30
// minutes later, so that the goal under way goes on. The alarms are fetched afresh at once, and sound again at
// the goal's new time.
async function delayHere(api, now = new Date()) {
  const { alarmPopup = null, ringing = null } = await api.storage.local.get(["alarmPopup", "ringing"]);
  const delay = ringing?.delay || alarmPopup?.delay;
  if (!delay) return;
  // The goal the alarm is about, by its start ("goal@600"), so that a late press still means that goal.
  const start = /^goal@\d+$/.test(delay) ? Number(delay.slice(5)) : undefined;
  await api.storage.local.remove(["alarmPopup", "ringing"]);
  const pad = n => String(n).padStart(2, "0");
  return !!(await siteRequest(api, "/api/delay-goal", { method: "POST",
    body: JSON.stringify({ date: localDateKey(now), time: `${pad(now.getHours())}:${pad(now.getMinutes())}`, start }) }));
}

// ("I heard you", from wherever, removes the popup and the ringing state (the sound and the
// repeating follow). The site is told too, so the alarm stops on the user's other
// browsers and devices; and what was heard there stops it here.
async function siteRequest(api, path, options) {
  const { account = null } = await api.storage.local.get("account");
  if (!account?.token) return null;
  try {
    const reply = await request(account, path, options);
    return reply.ok ? reply.json() : null;
  } catch { return null; }
}

// "time" is the time of day it was heard ("HH:MM"), if it should be kept as when the user was up.
const tellHeard = (api, ids, time = null) => ids.length
  ? siteRequest(api, "/api/heard", { method: "POST", body: JSON.stringify({ ids, ...(time ? { time } : {}) }) }) : null;

async function heardElsewhere(api) {
  const reply = await siteRequest(api, "/api/heard");
  return reply ? Object.keys(reply.ids || {}) : [];
}

// Stops what the user has said they heard on another device, browser or tab.
async function syncHeard(api) {
  const { alarmPopup = null, ringing = null } = await api.storage.local.get(["alarmPopup", "ringing"]);
  const mine = [...(alarmPopup?.ids || []), ...(ringing?.hid ? [ringing.hid] : [])];
  if (!mine.length) return;
  const heard = await heardElsewhere(api);
  if (mine.some(id => heard.includes(id))) await api.storage.local.remove(["alarmPopup", "ringing"]);
}

// Takes away a popup nobody answered, after as long as an alarm may repeat.
async function expirePopup(api, now = Date.now()) {
  const { alarmPopup = null } = await api.storage.local.get("alarmPopup");
  if (alarmPopup && now - alarmPopup.at >= REPEAT.cap * 1000) await api.storage.local.remove("alarmPopup");
}

// The pages the site is served from.
const SITE_PATTERNS = ["https://goalshepherd.com/*", "https://www.goalshepherd.com/*", "https://goalshepherd.in/*", "https://www.goalshepherd.in/*",
  "https://minclutter.com/*", "https://www.minclutter.com/*", "http://localhost/*"];

// Where to show the Shepherds page: a tab of the site already open, which goes to it (one
// already there, or else the one in view) so that no new tab is made, on the address the
// user is signed in at; otherwise a new tab on the address the site was last used at.
function shepherdTarget(tabs, siteOrigin, base) {
  const open = tabs.filter(t => t.url);
  const best = open.find(t => new URL(t.url).pathname.startsWith("/shepherd"))
    || open.find(t => t.active && t.url.startsWith(siteOrigin || "\0")) || open.find(t => t.active) || open[0];
  if (best) return { tab: best, url: `${new URL(best.url).origin}/shepherds/` };
  const origin = siteOrigin || base;
  return origin ? { url: `${origin}/shepherds/` } : null;
}

// Opens, or brings forward, the site's Shepherds page, which shows the morning's clock.
async function showShepherd(api) {
  const { account = null, siteOrigin = null } = await api.storage.local.get(["account", "siteOrigin"]);
  const target = shepherdTarget(await api.tabs.query({ url: SITE_PATTERNS }), siteOrigin, account?.base);
  if (!target) return;
  if (!target.tab) {
    await api.tabs.create({ url: target.url });
    return;
  }
  // Already on the page: just bring it forward. Otherwise it goes to the page.
  await api.tabs.update(target.tab.id, target.tab.url === target.url ? { active: true } : { url: target.url, active: true });
  await api.windows?.update(target.tab.windowId, { focused: true });
}

// The alarms of the waking-up process: the wake-up one, and the start of each getting-ready step.
const wakingUp = alarm => /^(wake|stage\d+)(\+\d+)?$/.test(alarm.id || "");

async function playInBrowser(api, alarm) {
  await makeSound(api, alarm);
  // A quiet alarm is only heard: no popup, and nothing to answer.
  if (alarm.quiet) return;
  await showPopup(api, alarm).catch(console.error);
  // While waking up, the Shepherds page (the clock, the steps) is where to be.
  if (wakingUp(alarm)) await showShepherd(api).catch(console.error);
  if (alarm.repeat) await startRinging(api, alarm);
}

// The site names one device to sound the alarms (see the heartbeat in sync.js). Another one is
// silent only while that answer is recent; once it is older than a missed check-in or two, or has
// never come, this device sounds them, so that no alarm is lost to a device that has gone away.
const ANSWER_GOOD_FOR = 75 * 60 * 1000; // two and a half of the 30 minutes between the others' check-ins
const someoneElseSounds = (alerter, now) => !!alerter && alerter.mine === false && now - alerter.at < ANSWER_GOOD_FOR;

// One run at a time: the browser starting the script and the minute's tick can both call it at once,
// and two runs that both read "not sounded yet" would sound the same alarm twice.
let soundingQueue = Promise.resolve();
function soundDueAlarms(api, now = new Date()) {
  const run = soundingQueue.then(() => soundDueAlarmsNow(api, now));
  soundingQueue = run.catch(() => {});
  return run;
}

async function soundDueAlarmsNow(api, now) {
  const { alarmsInBrowser = true, instructions = null, soundedAlarms = {}, account = null, alerter = null } =
    await api.storage.local.get(["alarmsInBrowser", "instructions", "soundedAlarms", "account", "alerter"]);
  // Only while signed in: signed out, the website's page sounds them instead.
  if (!alarmsInBrowser || !instructions || !account?.token) return;
  if (someoneElseSounds(alerter, now.getTime())) return;
  const { due, sounded } = alarmsDue(instructions, soundedAlarms, now);
  if (!due.length) return;
  // Marked first, so that a slow sound can't be repeated by the next minute's check.
  await api.storage.local.set({ soundedAlarms: sounded });
  const heard = await heardElsewhere(api);
  const toSound = due.map(alarm => ({ ...alarm, hid: `${alarm.date} ${alarm.id}` })).filter(alarm => !heard.includes(alarm.hid));
  // One with a prelude is held until that has played, and with it the rest of the waking up due now.
  const first = toSound.find(alarm => alarm.prelude && preludeAddress(alarm.prelude, account.base));
  const held = first ? [first, ...toSound.filter(alarm => alarm !== first && wakingUp(alarm))] : [];
  // A later step of waking up doesn't wait for a song still on: it ends it.
  if (!first && toSound.some(wakingUp)) await releasePrelude(api);
  if (first) await startPrelude(api, held, preludeAddress(first.prelude, account.base)).catch(console.error);
  for (const alarm of toSound) if (!held.includes(alarm)) await playInBrowser(api, alarm).catch(console.error);
}

// ---- Preludes ----
// An alarm's "prelude" is a page of the website to be played first (see playPrelude in playback-core.js):
// the extension knows nothing of what it is. Its popup is shown at once, and it sounds when the page is
// over. Meanwhile "prelude" in storage holds it: { alarms }, and a browser alarm sees that it sounds even
// if the page never says it is over.

// The page's full address, or null unless it is on the website itself.
function preludeAddress(path, base) {
  try {
    const url = new URL(path, base);
    return url.origin === new URL(base).origin ? url.href : null;
  } catch { return null; }
}

// Firefox's background page plays it itself; Chrome asks its offscreen page to.
let stopHere = null;
async function playThere(api, url) {
  if (typeof document !== "undefined") {
    stopHere?.();
    stopHere = playPrelude(url, () => preludeOver(api).catch(console.error));
    return;
  }
  await openOffscreen(api);
  await api.runtime.sendMessage({ type: "play-prelude", url });
}

async function startPrelude(api, alarms, url) {
  await api.storage.local.set({ prelude: { alarms } });
  api.alarms.create("prelude", { delayInMinutes: PRELUDE.cap / 60 + 0.5 });
  if (!alarms[0].quiet) {
    await showPopup(api, alarms[0]).catch(console.error);
    await showShepherd(api).catch(console.error);
  }
  await playThere(api, url).catch(async error => { console.error(error); await releasePrelude(api); });
}

// Stops the music, and forgets what was waiting for it.
async function dropPrelude(api) {
  await api.storage.local.remove("prelude");
  api.alarms.clear("prelude");
  stopHere?.();
  stopHere = null;
  if (typeof document === "undefined") await api.runtime.sendMessage({ type: "stop-prelude" })?.catch(() => {});
}

// Sounds what was waiting for the music. What is spoken is said in one go, since one speech cuts off another.
async function releasePrelude(api) {
  const { prelude = null } = await api.storage.local.get("prelude");
  if (!prelude) return;
  await dropPrelude(api);
  const heard = await heardElsewhere(api);
  const held = prelude.alarms.filter(alarm => !heard.includes(alarm.hid));
  for (const alarm of held.slice(1)) if (!alarm.quiet) await showPopup(api, alarm).catch(console.error);
  for (const alarm of held.filter(a => a.sound !== "voice")) await makeSound(api, alarm).catch(console.error);
  const spoken = held.filter(a => a.sound === "voice");
  if (spoken.length) await makeSound(api, { ...spoken[0], text: spoken.map(a => a.text).join(" ") }).catch(console.error);
  const repeating = held.filter(a => a.repeat && !a.quiet).pop();
  if (repeating) await startRinging(api, repeating);
}

// Each minute while something is held: "I heard you" elsewhere stops the music too, and if the browser
// has closed the page that was playing, what was held sounds now.
async function checkPrelude(api) {
  const { prelude = null } = await api.storage.local.get("prelude");
  if (!prelude) return;
  await syncHeard(api);
  if (typeof document === "undefined" && !(await api.runtime.getContexts?.({ contextTypes: ["OFFSCREEN_DOCUMENT"] }))?.length) await preludeOver(api);
}

// The page says it is over: in turn with the alarms that are being sounded.
function preludeOver(api) {
  const run = soundingQueue.then(() => releasePrelude(api));
  soundingQueue = run.catch(() => {});
  return run;
}

if (typeof module !== "undefined") module.exports = { soundDueAlarms, preludeOver, checkPrelude, dropPrelude, preludeAddress, someoneElseSounds, deferHere, delayHere, alarmsDue, ringsAgain, withLine, shepherdTarget, wakingUp };
