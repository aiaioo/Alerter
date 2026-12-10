// Plays an alarm's sound in a page: tones for chime, bell and alarm, speech for
// voice. Used by offscreen.js (Chrome) and the background page (Firefox).
let alarmAudio;
let toneScale = 1; // from the website's volume setting (toneLevel in playback-core.js)
function alarmTone(frequency, start, length, volume = 0.6) {
  alarmAudio ??= new AudioContext();
  const osc = alarmAudio.createOscillator(), gain = alarmAudio.createGain();
  osc.frequency.value = frequency;
  osc.connect(gain).connect(alarmAudio.destination);
  const t = alarmAudio.currentTime + start;
  gain.gain.setValueAtTime(volume * toneScale, t);
  gain.gain.exponentialRampToValueAtTime(0.001, t + length);
  osc.start(t);
  osc.stop(t + length);
}
const ALARM_TONES = {
  chime: () => [523, 659, 784].forEach((f, i) => alarmTone(f, i * 0.35, 0.9)),
  bell: () => { alarmTone(880, 0, 1.6); alarmTone(1760, 0, 1.2, 0.08); },
  alarm: () => { for (let i = 0; i < 8; i++) alarmTone(i % 2 ? 880 : 1175, i * 0.25, 0.2); },
};
// "voice" is the name of the voice the user chose, if any (see pickVoice in playback-core.js).
let stopMusic = null;
function playSound(sound, text, voice = "", style = "", minutes = 0, volume = DEFAULT_VOLUME) {
  toneScale = toneLevel(volume);
  if (sound === "lullaby") {
    // Soft music for "minutes", from playback-core.js.
    stopMusic?.();
    alarmAudio ??= new AudioContext();
    alarmAudio.resume();
    stopMusic = playLullaby(alarmAudio, minutes || 15);
  } else if (sound === "voice" && globalThis.speechSynthesis) {
    speechSynthesis.cancel();
    const speech = new SpeechSynthesisUtterance(text);
    const voices = speechSynthesis.getVoices().map(v => ({ name: v.name, lang: v.lang, local: v.localService, voice: v }));
    const chosen = typeof pickVoice === "function" ? pickVoice(voices, voice, navigator.language, style === "gentle") : null;
    if (chosen) { speech.voice = chosen.voice; speech.lang = chosen.lang; }
    if (typeof SPEECH_STYLES !== "undefined") Object.assign(speech, SPEECH_STYLES[style] || {});
    speechSynthesis.speak(speech);
  } else {
    (ALARM_TONES[sound] || ALARM_TONES.chime)();
  }
}
