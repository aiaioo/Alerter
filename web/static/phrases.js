// Rules for spotting keyphrases that would let almost any video through.
const COMMON = new Set(("a an the and or of to in on for with is are be it this that my your you i we how what why " +
  "when who new best top video videos shorts full live official part episode day today free easy guide tutorial " +
  "review news show vs get make can do all more one first").split(" "));
const BROAD = new Set(("learn learning model models data science tech technology computer code system design " +
  "agent agents network training study course tips work life business music game games").split(" "));

// Returns a warning for the keyphrase, or null if it looks selective enough.
function phraseWarning(phrase) {
  const tokens = phrase.toLowerCase().match(/[\p{L}\p{M}\p{N}+#]+/gu) || [];
  if (!tokens.length) return `"${phrase}" has no letters or numbers, so it matches nothing.`;
  if (tokens.every(t => COMMON.has(t))) return `"${phrase}" is made of very common words and will match many unrelated titles.`;
  if (tokens.length > 1) return null;
  if (tokens[0].length === 1) return `"${phrase}" is a single character and will match unrelated titles.`;
  if (BROAD.has(tokens[0])) return `"${phrase}" is broad on its own. Try a more specific phrase of two or more words.`;
  return null;
}

// Whether two time slots ({days, start, end}) share any time in the week. An end
// at or before the start runs into the next day, including Saturday into Sunday.
function windowsOverlap(a, b) {
  const WEEK = 7 * 24 * 60;
  const minutes = hhmm => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));
  const spans = w => w.days.map(day => {
    const start = day * 24 * 60 + minutes(w.start);
    return [start, start + ((minutes(w.end) - minutes(w.start) + 24 * 60) % (24 * 60) || 24 * 60)];
  });
  return spans(a).some(([s1, e1]) => spans(b).some(([s2, e2]) =>
    [-WEEK, 0, WEEK].some(shift => s1 < e2 + shift && s2 + shift < e1)));
}

if (typeof module !== "undefined") module.exports = { phraseWarning, windowsOverlap };
