// Run with: node extension/test_tabtime.js
const assert = require("node:assert");
const t = require("./tabtime.js");

const MIN = 60000, T0 = Date.UTC(2026, 11, 10, 9, 0, 0);
const empty = { current: null, log: [] };

// Only web pages are tracked, without the part after "#".
assert.strictEqual(t.trackable("https://a.com/x?y=1#top"), "https://a.com/x?y=1");
assert.strictEqual(t.trackable("chrome://extensions"), null);
assert.strictEqual(t.trackable("about:blank"), null);
assert.strictEqual(t.trackable(undefined), null);

// A tab in front for a span of time: the address, and when it began and ended.
let s = t.trackTo(empty, "https://a.com/", T0);
assert.deepStrictEqual(s.current, { url: "https://a.com/", start: T0, seen: T0 });
for (const m of [1, 2, 3, 4]) s = t.trackTo(s, "https://a.com/", T0 + m * MIN); // the clock ticks while it is in front
s = t.trackTo(s, "https://a.com/#section", T0 + 5 * MIN); // the same page: still in front
assert.strictEqual(s.current.start, T0);
assert.deepStrictEqual(s.log, []);
for (const m of [6, 7, 8, 9]) s = t.trackTo(s, "https://a.com/", T0 + m * MIN);
s = t.trackTo(s, "https://b.com/page", T0 + 10 * MIN);
assert.deepStrictEqual(s.log, [{ url: "https://a.com/", start: T0, end: T0 + 10 * MIN }]);
assert.strictEqual(s.current.url, "https://b.com/page");
// Leaving for a browser page (or nothing in front) ends the span.
s = t.trackTo(s, "https://b.com/page", T0 + 11 * MIN);
s = t.trackTo(s, "chrome://newtab/", T0 + 12 * MIN);
assert.strictEqual(s.current, null);
assert.strictEqual(s.log.length, 2);
assert.deepStrictEqual(s.log[1], { url: "https://b.com/page", start: T0 + 10 * MIN, end: T0 + 12 * MIN });
s = t.trackTo(s, null, T0 + 13 * MIN);
assert.strictEqual(s.log.length, 2);

// A tab in front only for a moment is not kept; one coming back at once continues its span.
let q = t.trackTo(empty, "https://a.com/", T0);
q = t.trackTo(q, "https://b.com/", T0 + 1000);
assert.deepStrictEqual(q.log, []);
q = t.trackTo(q, "https://a.com/", T0 + 20 * 1000);
for (const m of [1, 2, 3, 4]) q = t.trackTo(q, "https://a.com/", T0 + m * MIN);
q = t.trackTo(q, "https://c.com/", T0 + 5 * MIN);
q = t.trackTo(q, "https://a.com/", T0 + 5 * MIN + 10000);
for (const m of [6, 7]) q = t.trackTo(q, "https://a.com/", T0 + m * MIN);
q = t.trackTo(q, "https://d.com/", T0 + 8 * MIN);
assert.deepStrictEqual(q.log.filter(x => x.url === "https://a.com/"), [{ url: "https://a.com/", start: T0 + 20000, end: T0 + 5 * MIN }, { url: "https://a.com/", start: T0 + 5 * MIN + 10000, end: T0 + 8 * MIN }]);
const joined = t.addSpan([{ url: "u", start: T0, end: T0 + 60000 }], { url: "u", start: T0 + 70000 }, T0 + 130000);
assert.deepStrictEqual(joined, [{ url: "u", start: T0, end: T0 + 130000 }]);

// A tab last seen long ago was closed with the browser: its span ends when it was last seen.
let c = { current: { url: "https://a.com/", start: T0, seen: T0 + 30 * MIN }, log: [] };
assert.strictEqual(t.recover(c, T0 + 31 * MIN), c);
c = t.recover(c, T0 + 5 * 60 * MIN);
assert.strictEqual(c.current, null);
assert.deepStrictEqual(c.log, [{ url: "https://a.com/", start: T0, end: T0 + 30 * MIN }]);
const same = t.trackTo({ current: { url: "https://a.com/", start: T0, seen: T0 + 30 * MIN }, log: [] }, "https://a.com/", T0 + 5 * 60 * MIN);
assert.deepStrictEqual(same.log, [{ url: "https://a.com/", start: T0, end: T0 + 30 * MIN }]); // not one long span
assert.strictEqual(same.current.start, T0 + 5 * 60 * MIN);

// Old spans go.
const old = [{ url: "o", start: 0, end: 60000 }, { url: "n", start: T0, end: T0 + 60000 }];
assert.deepStrictEqual(t.prune(old, T0 + 60000).map(x => x.url), ["n"]);

// A day's spans, clipped to it, with the tab in front now included.
const state = { current: { url: "https://now.com/", start: T0 + 50 * MIN, seen: T0 + 55 * MIN }, log: [{ url: "https://a.com/", start: T0 - 30 * MIN, end: T0 + 10 * MIN }, { url: "https://z.com/", start: T0 - 99 * MIN, end: T0 - 90 * MIN }] };
assert.deepStrictEqual(t.spansBetween(state, T0, T0 + 24 * 60 * MIN, T0 + 56 * MIN), [
  { url: "https://a.com/", start: T0, end: T0 + 10 * MIN }, { url: "https://now.com/", start: T0 + 50 * MIN, end: T0 + 56 * MIN }]);
console.log("tab time tests passed");
