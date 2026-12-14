// The mechanics of sounding an alarm, which know nothing about what any alarm is for: how a
// repeating alarm repeats, which voice speaks and how, soft music, and the date as a key. The
// website (alarms.js) and the browser extension both play alarms with this file, and it is
// copied word for word into the extension (extension/test.js checks), so a new Shepherd, or any
// change to what alarms there are, never changes it; the extension is given the alarms by the
// website (GET /api/alarms) and plays them. No page access, so Node can test it.

// A repeating alarm sounds again this often, for this long at most (seconds).
const REPEAT = { every: 30, cap: 600 };

// How loud the chime, bell and alarm tones are, as a percentage (10 to 100, 60 unless the user
// chose); gives what to multiply each tone's usual loudness by. The voice has its own volume.
const DEFAULT_VOLUME = 60;
const toneLevel = percent => Math.min(100, Math.max(10, Number(percent) || DEFAULT_VOLUME)) / DEFAULT_VOLUME;

// How an alarm is delivered, apart from its words: "gentle" is slower and softer, for
// waking up. Rate and pitch are as the browser's speech and chrome.tts take them.
const SPEECH_STYLES = { gentle: { rate: 0.85, pitch: 1.1 } };

// Voices that sound soft and warm, preferred (a little) for a gentle alarm.
const SOFT_VOICES = /^(allison|ava|fiona|joana|karen|kate|moira|nicky|samantha|serena|siri|susan|tessa|victoria|zoe)\b/i;

const ROBOT_VOICES = /^(agnes|albert|bad news|bahh|bells|boing|bubbles|cellos|deranged|fred|good news|hysterical|jester|junior|kathy|organ|princess|ralph|superstar|trinoids|whisper|wobble|zarvox)\b/i;
function voiceScore(voice, lang, soft) {
  const want = String(lang || "en").toLowerCase().replace("_", "-"), have = String(voice.lang || "").toLowerCase().replace("_", "-");
  if (have.slice(0, 2) !== want.slice(0, 2)) return -Infinity;
  let score = have === want ? 5 : 0;
  if (/premium|enhanced|natural|neural|siri/i.test(voice.name)) score += 20;
  else if (/^google/i.test(voice.name)) score += 10;
  if (voice.local) score += 2;
  if (soft && SOFT_VOICES.test(voice.name)) score += 8;
  if (ROBOT_VOICES.test(voice.name)) score -= 50;
  return score;
}
// Which voice speaks. Voices are { name, lang ("en-US"), local }, whatever the browser's
// speech or the extension's tts gives. The one named is used if there is one. Otherwise
// the best in the user's language: Premium, Enhanced, Natural or Neural ones first, then
// Google's, then ones on this computer, and never the old novelty and robot voices. Gives
// null when none suits, and the browser's own default is used then.
function pickVoice(voices, wanted, lang, soft = false) {
  const named = wanted && voices.find(v => v.name === wanted);
  if (named) return named;
  let best = null, top = -Infinity;
  for (const voice of voices) {
    const score = voiceScore(voice, lang, soft);
    if (score > top) { best = voice; top = score; }
  }
  return top > -40 ? best : null;
}

// Soft, slow music for falling asleep, made of tones: every few seconds a note from a calm
// scale, each fading slowly, for "minutes" and fading out at the end. "ctx" is an AudioContext.
// Gives a function that stops it early. (Takes the context, so it needs no page access.)
function playLullaby(ctx, minutes) {
  const SCALE = [196, 220, 261.63, 293.66, 329.63, 392, 440, 523.25];
  const start = ctx.currentTime, end = start + minutes * 60, fade = Math.min(20, minutes * 30);
  const master = ctx.createGain();
  master.connect(ctx.destination);
  master.gain.setValueAtTime(0.0001, start);
  master.gain.exponentialRampToValueAtTime(1, start + Math.min(3, minutes * 30));
  master.gain.setValueAtTime(1, Math.max(start + 3, end - fade));
  master.gain.exponentialRampToValueAtTime(0.0001, end);
  let timer, stopped = false;
  const note = () => {
    if (stopped || ctx.currentTime >= end) return;
    const t = ctx.currentTime, frequency = SCALE[Math.floor(Math.random() * SCALE.length)];
    for (const [multiple, volume] of [[1, 0.12], [2, 0.04]]) {
      const osc = ctx.createOscillator(), gain = ctx.createGain();
      osc.frequency.value = frequency * multiple;
      osc.connect(gain).connect(master);
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(volume, t + 0.9);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 6);
      osc.start(t);
      osc.stop(t + 6.2);
    }
    timer = setTimeout(note, 2200 + Math.random() * 2200);
  };
  note();
  return () => {
    stopped = true;
    clearTimeout(timer);
    master.gain.cancelScheduledValues(ctx.currentTime);
    master.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.3);
  };
}

// Some alarms have a "prelude": a page of the website, such as one playing a song, to be played
// first, the alarm sounding when it is over. The page tells its parent { from: "minclutter-player",
// state: "playing", "ended" or "error" }. It is waited for "start" seconds to begin, and "cap"
// seconds at most, so that the alarm always sounds.
const PRELUDE = { start: 20, cap: 600 };

// Plays such a page in a frame inside "parent", and calls done() once, when it is over or has
// failed. Gives a function that stops it early, without calling done(). (Needs a page.)
function playPrelude(url, done, parent = document.body) {
  const frame = Object.assign(document.createElement("iframe"), { title: "Music", allow: "autoplay; encrypted-media" });
  const origin = new URL(url, location.href).origin;
  let over = false;
  const stop = () => {
    if (over) return false;
    over = true;
    clearTimeout(starting);
    clearTimeout(cap);
    removeEventListener("message", told);
    frame.remove();
    return true;
  };
  const finish = () => { if (stop()) done(); };
  const starting = setTimeout(finish, PRELUDE.start * 1000);
  const cap = setTimeout(finish, PRELUDE.cap * 1000);
  const told = event => {
    if (event.source !== frame.contentWindow || event.origin !== origin || event.data?.from !== "minclutter-player") return;
    if (event.data.state === "playing") clearTimeout(starting);
    else finish();
  };
  addEventListener("message", told);
  frame.src = url;
  parent.append(frame);
  return stop;
}

// A date as "YYYY-MM-DD" in the user's own time zone, for asking the website for the day's alarms.
const localDateKey = (date = new Date()) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

if (typeof module !== "undefined") module.exports = { DEFAULT_VOLUME, toneLevel, REPEAT, SPEECH_STYLES, pickVoice, playLullaby, PRELUDE, playPrelude, localDateKey };
