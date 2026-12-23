// Sounds the alarms of the daily routine (routine-core.js) while any page of the
// site is open, and offers playAlarm for trying a sound out. Each alarm also shows
// a popup on the page, since browsers allow sound only after the page has been used. One set
// to repeat sounds again every 30 seconds, for 10 minutes at most, until it is turned
// off. With several tabs open, only one sounds an alarm.
(() => {
  let audio;
  // The first click or key on any page unlocks sound for later alarms.
  const unlock = () => {
    audio ??= new AudioContext();
    audio.resume();
    window.speechSynthesis?.speak(new SpeechSynthesisUtterance(""));
    removeEventListener("pointerdown", unlock);
    removeEventListener("keydown", unlock);
  };
  addEventListener("pointerdown", unlock);
  addEventListener("keydown", unlock);

  let level = toneLevel(); // set from the routine's volume each time an alarm plays
  const tone = (frequency, start, length, volume = 0.6) => {
    audio ??= new AudioContext();
    const osc = audio.createOscillator(), gain = audio.createGain();
    osc.frequency.value = frequency;
    osc.connect(gain).connect(audio.destination);
    const t = audio.currentTime + start;
    gain.gain.setValueAtTime(volume * level, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + length);
    osc.start(t);
    osc.stop(t + length);
  };
  const PATTERNS = {
    chime: () => [523, 659, 784].forEach((f, i) => tone(f, i * 0.35, 0.9)),
    bell: () => { tone(880, 0, 1.6); tone(1760, 0, 1.2, 0.08); },
    alarm: () => { for (let i = 0; i < 8; i++) tone(i % 2 ? 880 : 1175, i * 0.25, 0.2); },
  };

  // The browser's voices, in the shape pickVoice takes. They may arrive a moment after the page.
  const voices = () => (window.speechSynthesis?.getVoices() || []).map(v => ({ name: v.name, lang: v.lang, local: v.localService, voice: v }));
  window.speechVoices = voices;
  // "voiceName" is for trying one out; otherwise the routine's, else the best there is.
  // Soft music, which plays for a while, and can be stopped.
  let stopMusic = null;
  let stopVideo = null; // A lullaby from YouTube, in a small box of its own with a button to stop it.
  window.stopMusic = () => { stopMusic?.(); stopMusic = null; stopVideo?.(); stopVideo = null; };
  function playLullabyVideo(url) {
    window.stopMusic();
    const box = Object.assign(document.createElement("div"), { className: "lullaby-player music-sample" });
    const stop = Object.assign(document.createElement("button"), { type: "button", textContent: "Stop music", onclick: () => window.stopMusic() });
    box.append(stop);
    document.body.append(box);
    const end = playPrelude(url, () => { box.remove(); stopVideo = null; }, box);
    stopVideo = () => { end(); box.remove(); };
  }
  // Music already playing stops when the Sleep Shepherd is switched off, or all alarms are, here or elsewhere.
  window.hushMusic = () => {
    const routine = routineOf(store.get("routine"));
    if (!routine.enabled || routine.sleepShepherdOn === false) window.stopMusic();
  };
  addEventListener("store", event => { if (event.detail === "routine") window.hushMusic(); });

  // "style" is how it is said (SPEECH_STYLES in routine-core.js): gentle, for waking up.
  // "minutes" is how long soft music plays.
  // "percent" is for trying a volume out; otherwise the routine's.
  window.playAlarm = (sound, text, voiceName, style, minutes, percent) => {
    level = toneLevel(percent ?? routineOf(store.get("routine")).volume);
    if (sound === "lullaby") {
      window.stopMusic();
      audio ??= new AudioContext();
      audio.resume();
      stopMusic = playLullaby(audio, minutes || 15);
    } else if (sound === "voice" && window.speechSynthesis) {
      speechSynthesis.cancel();
      // A voice reads "Adv." as "adv", so it is written out (as written_out in alarms.py).
      const speech = new SpeechSynthesisUtterance(text.replace(/\bAdv\b\.?/gi, "Advocate"));
      const chosen = pickVoice(voices(), voiceName ?? routineOf(store.get("routine")).voice, navigator.language, style === "gentle");
      if (chosen) { speech.voice = chosen.voice; speech.lang = chosen.lang; }
      Object.assign(speech, SPEECH_STYLES[style] || {});
      speechSynthesis.speak(speech);
    } else if (PATTERNS[sound]) {
      PATTERNS[sound]();
    } else if (sound === "voice") {
      PATTERNS.chime();
    }
  };

  // A banner on the page that stays until it is dismissed, so that an alarm is seen
  // even if the browser would not play its sound. A new one closes those before it:
  // they are hidden, not removed, so that "I heard you" still answers them.
  // "hid" names the alarm, for telling the server it was heard.
  // "after" is what is said once it is heard.
  // "defer" says that waking up or going to bed can be put off ("wake" or "sleep").
  // "delay" says that the next goal can be started later, so that the goal under way goes on ("goal").
  function banner(text, hid, after, defer, delay) {
    let box = document.getElementById("alarm-banner");
    if (!box) {
      box = Object.assign(document.createElement("div"), { id: "alarm-banner", role: "alertdialog", ariaLabel: "Alarm" });
      document.body.append(box);
    }
    const earlier = [...box.querySelectorAll("p")];
    earlier.forEach(p => { p.hidden = true; });
    // What could be deferred or delayed still can be.
    defer ||= earlier.map(p => p.dataset.defer).find(Boolean);
    delay ||= earlier.map(p => p.dataset.delay).find(Boolean);
    const line = Object.assign(document.createElement("p"), { textContent: text });
    if (hid) line.dataset.hid = hid;
    if (after) line.dataset.after = after;
    if (defer) line.dataset.defer = defer;
    if (delay) line.dataset.delay = delay;
    const close = Object.assign(document.createElement("button"), { type: "button", textContent: "I heard you" });
    close.onclick = () => window.heardAlarm();
    line.append(close);
    if (defer) {
      const later = Object.assign(document.createElement("button"), { type: "button", className: "defer", textContent: `Defer ${DEFER_MINUTES} minutes` });
      later.onclick = () => window.deferAlarm();
      line.append(later);
    }
    if (delay) {
      const delayed = Object.assign(document.createElement("button"), { type: "button", className: "defer", textContent: `Delay next goal ${DELAY_GOAL_MINUTES} minutes` });
      delayed.onclick = () => window.delayGoal();
      line.append(delayed);
    }
    box.append(line);
    close.focus();
    // Gone by itself once it has stopped repeating.
    return () => line.remove();
  }

  // Of several tabs, the first to claim an alarm sounds it.
  function claim(id) {
    const key = `alarm ${id}`, mine = String(Math.random());
    try {
      if (localStorage.getItem(key)) return false;
      localStorage.setItem(key, mine);
      const old = Object.keys(localStorage).filter(k => k.startsWith("alarm ") && !k.startsWith(`alarm ${id.slice(0, 10)}`));
      old.forEach(k => localStorage.removeItem(k));
      return localStorage.getItem(key) === mine;
    } catch { return true; }
  }

  // An alarm that repeats keeps its state in this tab's session, so that it carries
  // on when the tab moves to another page of the site.
  let stopRinging = null;

  const shownIds = () => [...document.querySelectorAll("#alarm-banner p")].map(line => line.dataset.hid).filter(Boolean);
  const silence = () => {
    dropMusic();
    stopRinging?.();
    document.querySelectorAll("#alarm-banner p").forEach(line => line.remove());
    window.speechSynthesis?.cancel();
  };

  // "I heard you": silences this page's alarm and the browser extension's, and tells the
  // server, so that the same alarm stops on the user's other tabs, browsers and devices.
  window.heardAlarm = () => {
    const ids = shownIds();
    const after = [...document.querySelectorAll("#alarm-banner p")].map(line => line.dataset.after).filter(Boolean);
    silence();
    // What an alarm says once it is heard, such as that the rest need no answer.
    if (after.length) window.playAlarm("voice", after.join(" "));
    if (ids.length) {
      // The time of day is the user's own, which the server can't know: it is when they were up.
      fetch("/api/heard", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids, time: clockNow() }) })
        .then(() => store.refresh()).catch(() => {});
    }
    window.postMessage({ from: "minclutter-page", type: "stop-alarm" }, location.origin);
  };

  const clockNow = (now = new Date()) => `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;

  // "Delay next goal": silences the alarm, as if heard (without saying when the user was up), and has the
  // server start the next goal 30 minutes later, so that the goal under way goes on (it paints today's hours
  // on the Plan page). The alarms for the goal then sound afresh, at its new time.
  const DELAY_GOAL_MINUTES = 30;
  window.delayGoal = async () => {
    const now = new Date();
    const ids = shownIds();
    // The goal the alarm is about, by its start ("goal@600"), so that a late press still means that goal.
    const delay = [...document.querySelectorAll("#alarm-banner p")].map(l => l.dataset.delay).find(Boolean)
      || (() => { try { return JSON.parse(sessionStorage.getItem("ringing") || "null")?.alarm?.delay; } catch { return null; } })() || "";
    const start = /^goal@(\d+)$/.test(delay) ? Number(delay.slice(5)) : undefined;
    const ringing = (() => { try { return JSON.parse(sessionStorage.getItem("ringing") || "null")?.alarm?.hid; } catch { return null; } })();
    silence();
    // The extension's alarm stops too.
    window.postMessage({ from: "minclutter-page", type: "defer-alarm", kind: "goal", date: keyOf(now), time: clockNow(now) }, location.origin);
    const headers = { "Content-Type": "application/json" };
    if (ids.length || ringing) fetch("/api/heard", { method: "POST", credentials: "same-origin", headers, body: JSON.stringify({ ids: ids.length ? ids : [ringing] }) }).catch(() => {});
    try {
      const reply = await fetch("/api/delay-goal", { method: "POST", credentials: "same-origin", headers, body: JSON.stringify({ date: keyOf(now), time: clockNow(now), start }) });
      if (reply.ok) { window.speechSynthesis && window.playAlarm("voice", `The next goal is delayed ${DELAY_GOAL_MINUTES} minutes.`); await store.refresh(true); }
    } catch {}
  };

  // What the alarm on show can defer, "wake" or "sleep", or "".
  window.deferrable = () => {
    const line = [...document.querySelectorAll("#alarm-banner p")].find(l => l.dataset.defer);
    if (line) return line.dataset.defer;
    try { return JSON.parse(sessionStorage.getItem("ringing") || "null")?.alarm?.defer || document.documentElement.dataset.defer || ""; } catch { return ""; }
  };

  // "Defer 30 minutes": silences the alarm, as if heard (without saying when the user was up), and
  // puts the whole wake-up or sleep flow 30 minutes later. The server keeps the deferral and the time
  // it was asked for; the alarms then sound again at the new times.
  window.deferAlarm = async () => {
    const kind = window.deferrable();
    if (!kind) return;
    const now = new Date();
    const ids = shownIds();
    const ringing = (() => { try { return JSON.parse(sessionStorage.getItem("ringing") || "null")?.alarm?.hid; } catch { return null; } })();
    silence();
    window.postMessage({ from: "minclutter-page", type: "defer-alarm", kind, date: keyOf(now), time: clockNow(now) }, location.origin);
    const headers = { "Content-Type": "application/json" };
    // Not "heard" without a time, so that the deferral is not taken for waking up.
    if (ids.length || ringing) fetch("/api/heard", { method: "POST", credentials: "same-origin", headers, body: JSON.stringify({ ids: ids.length ? ids : [ringing] }) }).catch(() => {});
    try {
      const reply = await fetch("/api/defer", { method: "POST", credentials: "same-origin", headers, body: JSON.stringify({ kind, date: keyOf(now), time: clockNow(now) }) });
      if (reply.ok) { window.speechSynthesis && window.playAlarm("voice", `Deferred ${DEFER_MINUTES} minutes.`); await store.refresh(true); }
    } catch {}
  };

  // The alarms heard on any of the user's devices lately (ids as "2026-12-10 wake").
  async function heardElsewhere() {
    try {
      const reply = await fetch("/api/heard", { credentials: "same-origin" });
      return reply.ok ? Object.keys((await reply.json()).ids || {}) : [];
    } catch { return []; }
  }
  // While this page shows an alarm, it stops when another device says it was heard.
  setInterval(async () => {
    const mine = shownIds();
    if (!mine.length) return;
    const heard = await heardElsewhere();
    if (mine.some(id => heard.includes(id))) silence();
  }, 5000);
  // Whether an alarm is ringing, here or in the extension.
  window.alarmRinging = () => !!sessionStorage.getItem("ringing") || !!sessionStorage.getItem("prelude") || document.documentElement.dataset.ringing === "1";

  function startRinging(alarm, started) {
    sessionStorage.setItem("ringing", JSON.stringify({ alarm, started }));
    let timer;
    const stop = () => { clearInterval(timer); sessionStorage.removeItem("ringing"); stopRinging = null; };
    stopRinging = stop;
    const gone = banner(alarm.text, alarm.hid, alarm.afterHeard, alarm.defer, alarm.delay);
    timer = setInterval(() => {
      if (Date.now() - started >= REPEAT.cap * 1000) { stop(); gone(); return; }
      window.playAlarm(alarm.sound, alarm.text, undefined, alarm.style);
    }, REPEAT.every * 1000);
  }
  try {
    const { alarm, started } = JSON.parse(sessionStorage.getItem("ringing") || "null") || {};
    if (alarm && Date.now() - started < REPEAT.cap * 1000) startRinging(alarm, started);
    else sessionStorage.removeItem("ringing");
  } catch { sessionStorage.removeItem("ringing"); }

  // A popup handed on by the page that switched to this one.
  try {
    const handed = JSON.parse(sessionStorage.getItem("popup") || "null");
    sessionStorage.removeItem("popup");
    if (handed && Date.now() - handed.at < 30000) addEventListener("DOMContentLoaded", () => banner(handed.text, handed.hid, handed.after, handed.defer));
  } catch { sessionStorage.removeItem("popup"); }

  // When a new week begins, the calendar planned for it becomes this week's (empty, if it was not planned)
  // and the next is empty again (weeks-core.js). Done by whichever page sees it first.
  function rollOver() {
    const done = rolledOver(store.get("goals"), store.get(NEXT_KEY), keyOf(new Date()));
    if (!done) return;
    store.set(NEXT_KEY, done.next);
    if (done.goals === store.get("goals")) return; // only next week was made ready
    store.set("goals", done.goals).then(() => window.postMessage({ from: "minclutter-page", type: "goals" }, location.origin));
    dispatchEvent(new CustomEvent("store", { detail: "goals" }));
  }
  rollOver();

  // An alarm with a prelude (a song before the wake-up): it, and what else of the morning is due with it,
  // sound when that has played. Kept in the tab's session, so that it starts again on another page.
  let stopSong = null;
  function dropMusic() {
    stopSong?.();
    stopSong = null;
    sessionStorage.removeItem("prelude");
  }
  function startMusic(held) {
    dropMusic();
    sessionStorage.setItem("prelude", JSON.stringify({ held, at: Date.now() }));
    const [first] = held;
    const gone = banner(first.text, first.hid, first.afterHeard, first.defer);
    stopSong = playPrelude(first.prelude, () => { gone(); releaseMusic(held); },
      document.querySelector(`#alarm-banner p[data-hid="${first.hid}"]`));
  }
  function releaseMusic(held) {
    dropMusic();
    const repeating = held.filter(a => a.repeat).pop();
    for (const alarm of held) if (alarm !== repeating) banner(alarm.text, alarm.hid, alarm.afterHeard, alarm.defer);
    for (const alarm of held.filter(a => a.sound !== "voice")) window.playAlarm(alarm.sound, alarm.text);
    // What is spoken is said in one go, since one speech cuts off another.
    const spoken = held.filter(a => a.sound === "voice");
    if (spoken.length) window.playAlarm("voice", spoken.map(a => a.text).join(" "), undefined, spoken[0].style);
    if (repeating) startRinging(repeating, Date.now());
  }
  addEventListener("DOMContentLoaded", () => {
    try {
      const { held, at } = JSON.parse(sessionStorage.getItem("prelude") || "null") || {};
      if (held && Date.now() - at < PRELUDE.cap * 1000) startMusic(held);
      else sessionStorage.removeItem("prelude");
    } catch { sessionStorage.removeItem("prelude"); }
  });

  // The alarms that have sounded today, so that each sounds once.
  const sounded = new Set();
  async function check() {
    rollOver();
    const saved = store.get("routine");
    // The extension, if there is one, sounds them.
    if (!routineOf(saved).enabled || document.documentElement.dataset.alarmsBy === "extension") return;
    const now = new Date(), key = keyOf(now);
    const minutes = now.getHours() * 60 + now.getMinutes();
    const tasks = (store.get("tasks") || []).map(t => upgrade(t, () => crypto.randomUUID()));
    let waitingFor = null; // What waits for music.
    const seen = withContentTime(store.get("goals") || [], store.get("content-days"));
    for (const alarm of alarmsFor(key, routineOf(saved), goalsForAlarms(seen, store.get(NEXT_KEY), store.get("actuals"), key, key), tasks, shiftOf(store.get("shifts"), key), goalsForAlarms(seen, store.get(NEXT_KEY), store.get("actuals"), addDays(key, 1), key))) {
      const id = `${key} ${alarm.id}`;
      // An alarm is still due for two minutes, in case the page was busy.
      if (alarm.at > minutes || alarm.at < minutes - 1 || sounded.has(id)) continue;
      sounded.add(id);
      if (!claim(id)) continue;
      // Already heard on another device: nothing to sound.
      if ((await heardElsewhere()).includes(id)) continue;
      // A lullaby plays where the user is, with no popup and nothing to sound after it.
      if (alarm.prelude && alarm.quiet) { playLullabyVideo(alarm.prelude); continue; }
      const waking = /^(wake|stage\d+)(\+\d+)?$/.test(alarm.id);
      if (alarm.prelude || (waitingFor && waking)) { (waitingFor ||= []).push({ ...alarm, hid: id }); continue; }
      // A later step of waking up doesn't wait for a song still on: it ends it.
      const song = waking && JSON.parse(sessionStorage.getItem("prelude") || "null");
      if (song) releaseMusic(song.held);
      window.playAlarm(alarm.sound, alarm.text, undefined, alarm.style, alarm.minutes);
      // A quiet alarm is only heard: no popup, and nothing to answer.
      if (alarm.quiet) continue;
      const move = waking && location.pathname !== "/shepherds/";
      // While waking up, the Shepherd page (the clock, the steps) is where to be. The popup
      // follows: a repeating alarm resumes from the session, one that doesn't is handed on.
      if (move && !alarm.repeat) sessionStorage.setItem("popup", JSON.stringify({ text: alarm.text, hid: id, defer: alarm.defer, after: alarm.afterHeard, at: Date.now() }));
      if (alarm.repeat) startRinging({ ...alarm, hid: id }, Date.now());
      else if (!move) banner(alarm.text, id, alarm.afterHeard, alarm.defer, alarm.delay);
      if (move) { location.href = "/shepherds/"; return; }
    }
    if (!waitingFor) return;
    // The Shepherds page is where to be while waking up: the music starts there.
    if (location.pathname === "/shepherds/") return startMusic(waitingFor);
    sessionStorage.setItem("prelude", JSON.stringify({ held: waitingFor, at: Date.now() }));
    location.href = "/shepherds/";
  }
  setInterval(check, 15000);
  // Not at once, so that the extension has time to say it sounds the alarms.
  setTimeout(check, 3000);
})();
