// Sounds the alarms of the daily routine (routine-core.js) while any page of the
// site is open, and offers playAlarm for trying a sound out. Browsers allow
// sound only after the page has been used, so the first alarm may wait for that.
(() => {
  let audio;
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

  // The alarms that have sounded today, so that each sounds once.
  const sounded = new Set();
  function check() {
    const saved = store.get("routine");
    if (!saved?.enabled) return;
    const now = new Date(), key = keyOf(now);
    const minutes = now.getHours() * 60 + now.getMinutes();
    const tasks = (store.get("tasks") || []).map(t => upgrade(t, () => crypto.randomUUID()));
    for (const alarm of alarmsFor(key, routineOf(saved), store.get("goals") || [], tasks)) {
      const id = `${key} ${alarm.id}`;
      // An alarm is still due for two minutes, in case the page was busy.
      if (alarm.at > minutes || alarm.at < minutes - 1 || sounded.has(id)) continue;
      sounded.add(id);
      window.playAlarm(alarm.sound, alarm.text);
    }
  }
  setInterval(check, 15000);
  check();
})();
