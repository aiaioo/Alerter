// Sounds the alarms of the daily routine (routine-core.js) while any page of the
// site is open, and offers playAlarm for trying a sound out. Each alarm also shows
// on the page and, if allowed, as a notification, since browsers allow sound only
// after the page has been used. With several tabs open, only one sounds it.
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

  const tone = (frequency, start, length, volume = 0.25) => {
    audio ??= new AudioContext();
    const osc = audio.createOscillator(), gain = audio.createGain();
    osc.frequency.value = frequency;
    osc.connect(gain).connect(audio.destination);
    const t = audio.currentTime + start;
    gain.gain.setValueAtTime(volume, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + length);
    osc.start(t);
    osc.stop(t + length);
  };
  const PATTERNS = {
    chime: () => [523, 659, 784].forEach((f, i) => tone(f, i * 0.35, 0.9)),
    bell: () => { tone(880, 0, 1.6); tone(1760, 0, 1.2, 0.08); },
    alarm: () => { for (let i = 0; i < 8; i++) tone(i % 2 ? 880 : 1175, i * 0.25, 0.2); },
  };

  window.playAlarm = (sound, text) => {
    if (sound === "voice" && window.speechSynthesis) {
      speechSynthesis.cancel();
      speechSynthesis.speak(new SpeechSynthesisUtterance(text));
    } else if (PATTERNS[sound]) {
      PATTERNS[sound]();
    } else if (sound === "voice") {
      PATTERNS.chime();
    }
  };

  // A banner on the page that stays until it is dismissed, so that an alarm is seen
  // even if the browser would not play its sound.
  function banner(text) {
    let box = document.getElementById("alarm-banner");
    if (!box) {
      box = Object.assign(document.createElement("div"), { id: "alarm-banner", role: "alert" });
      document.body.append(box);
    }
    const line = Object.assign(document.createElement("p"), { textContent: text });
    const close = Object.assign(document.createElement("button"), { type: "button", textContent: "Dismiss" });
    close.onclick = () => { line.remove(); window.speechSynthesis?.cancel(); };
    line.append(close);
    box.append(line);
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

  window.askForNotifications = () => { if (window.Notification?.permission === "default") Notification.requestPermission(); };

  // The alarms that have sounded today, so that each sounds once.
  const sounded = new Set();
  function check() {
    const saved = store.get("routine");
    // The extension, if there is one, sounds them.
    if (!saved?.enabled || document.documentElement.dataset.alarmsBy === "extension") return;
    const now = new Date(), key = keyOf(now);
    const minutes = now.getHours() * 60 + now.getMinutes();
    const tasks = (store.get("tasks") || []).map(t => upgrade(t, () => crypto.randomUUID()));
    for (const alarm of alarmsFor(key, routineOf(saved), store.get("goals") || [], tasks)) {
      const id = `${key} ${alarm.id}`;
      // An alarm is still due for two minutes, in case the page was busy.
      if (alarm.at > minutes || alarm.at < minutes - 1 || sounded.has(id)) continue;
      sounded.add(id);
      if (!claim(id)) continue;
      window.playAlarm(alarm.sound, alarm.text);
      banner(alarm.text);
      if (window.Notification?.permission === "granted") new Notification("Goal Shepherd", { body: alarm.text, tag: id });
    }
  }
  setInterval(check, 15000);
  // Not at once, so that the extension has time to say it sounds the alarms.
  setTimeout(check, 3000);
})();
