// Plays an alarm's sound in a page: tones for chime, bell and alarm, speech for
// voice. Used by offscreen.js (Chrome) and the background page (Firefox).
let alarmAudio;
function alarmTone(frequency, start, length, volume = 0.25) {
  alarmAudio ??= new AudioContext();
  const osc = alarmAudio.createOscillator(), gain = alarmAudio.createGain();
  osc.frequency.value = frequency;
  osc.connect(gain).connect(alarmAudio.destination);
  const t = alarmAudio.currentTime + start;
  gain.gain.setValueAtTime(volume, t);
  gain.gain.exponentialRampToValueAtTime(0.001, t + length);
  osc.start(t);
  osc.stop(t + length);
}
const ALARM_TONES = {
  chime: () => [523, 659, 784].forEach((f, i) => alarmTone(f, i * 0.35, 0.9)),
  bell: () => { alarmTone(880, 0, 1.6); alarmTone(1760, 0, 1.2, 0.08); },
  alarm: () => { for (let i = 0; i < 8; i++) alarmTone(i % 2 ? 880 : 1175, i * 0.25, 0.2); },
};
function playSound(sound, text) {
  if (sound === "voice" && globalThis.speechSynthesis) {
    speechSynthesis.cancel();
    speechSynthesis.speak(new SpeechSynthesisUtterance(text));
  } else {
    (ALARM_TONES[sound] || ALARM_TONES.chime)();
  }
}
