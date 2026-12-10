// Run with: node web/test_playback.js
// The mechanics of sounding an alarm (playback-core.js), which the website and the extension share.
const assert = require("node:assert");
const p = require("./static/playback-core.js");
// The tone volume is a percentage, 60 unless chosen, kept between 10 and 100.
assert.equal(p.toneLevel(), 1);
assert.equal(p.toneLevel(60), 1);
assert.equal(p.toneLevel(100), 100 / 60);
assert.equal(p.toneLevel(1), 10 / 60);
assert.equal(p.toneLevel(500), 100 / 60);
assert.equal(p.toneLevel("junk"), 1);

// Which voice speaks: the one named; else the best in the user's language, never a novelty voice.
{
  const v = (name, lang, local = true) => ({ name, lang, local });
  const voices = [v("Fred", "en-US"), v("Zarvox", "en-US"), v("Daniel", "en-GB"), v("Samantha (Enhanced)", "en-US"), v("Google US English", "en-US", false), v("Thomas", "fr-FR")];
  assert.equal(p.pickVoice(voices, "Daniel", "en-US").name, "Daniel");            // the one named
  assert.equal(p.pickVoice(voices, "", "en-US").name, "Samantha (Enhanced)");      // best quality first
  assert.equal(p.pickVoice(voices, "Nobody", "en-US").name, "Samantha (Enhanced)"); // a name this browser lacks
  assert.equal(p.pickVoice(voices.filter(x => x.name !== "Samantha (Enhanced)"), "", "en-US").name, "Google US English");
  assert.equal(p.pickVoice([v("Fred", "en-US"), v("Daniel", "en-GB"), v("Alice", "it-IT")], "", "en-US").name, "Daniel"); // same language, not the robot
  assert.equal(p.pickVoice(voices, "", "fr-CA").name, "Thomas");                   // the user's language
  assert.equal(p.pickVoice([v("Fred", "en-US"), v("Zarvox", "en-US")], "", "en-US"), null); // only novelty voices: the default
  assert.equal(p.pickVoice(voices, "", "de-DE"), null);                            // none in the language
  assert.equal(p.pickVoice([], "", "en-US"), null);
  // A gentle alarm leans to soft voices; the quality tier still comes first.
  const soft = [v("Daniel", "en-GB"), v("Samantha", "en-US"), v("Alex", "en-US")];
  assert.equal(p.pickVoice(soft, "", "en-US", true).name, "Samantha");
  assert.equal(p.pickVoice([v("Daniel", "en-GB"), v("Tom (Premium)", "en-US")], "", "en-US", true).name, "Tom (Premium)");
  assert.deepEqual(p.SPEECH_STYLES.gentle, { rate: 0.85, pitch: 1.1 });
}

// Soft music is made of tones, and stops when asked.
{
  const made = [];
  const node = () => ({ connect: x => x, gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {}, cancelScheduledValues() {}, setTargetAtTime() {} }, frequency: {}, start() {}, stop() {} });
  const ctx = { currentTime: 0, destination: {}, createGain: () => { made.push("gain"); return node(); }, createOscillator: () => { made.push("osc"); return node(); } };
  const stop = p.playLullaby(ctx, 15);
  assert(made.includes("osc"));
  stop(); // clears its timer, so Node can exit
}

// How a repeating alarm repeats, and the date key for asking the website for the day's alarms.
assert.deepEqual(p.REPEAT, { every: 30, cap: 600 });
assert.equal(p.localDateKey(new Date(2026, 11, 9, 23, 59)), "2026-12-09");
assert.equal(p.localDateKey(new Date(2027, 0, 5)), "2027-01-05");
console.log("playback tests passed");
