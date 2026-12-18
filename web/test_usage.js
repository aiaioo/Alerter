// Run with: node web/test_usage.js
const assert = require("node:assert");
const { belongs, addTime, spent, byTime } = require("./static/usage-core.js");

assert(belongs("https://www.youtube.com/watch?v=abc", "https://youtu.be/abc") > 0);
assert(belongs("https://www.youtube.com/watch?v=abc", "https://m.youtube.com/watch?v=abc&t=5s") > 0);
assert.equal(belongs("https://www.youtube.com/watch?v=abc", "https://www.youtube.com/watch?v=other"), 0);
assert(belongs("https://www.youtube.com/playlist?list=L1", "https://www.youtube.com/watch?v=x&list=L1") > 0);
assert(belongs("https://docs.a.com/guide", "https://docs.a.com/guide/part/2") > 0);
assert.equal(belongs("https://docs.a.com/guide", "https://docs.a.com/guidebook"), 0);
assert(belongs("https://a.com", "https://www.a.com/x/y") > 0);
assert.equal(belongs("https://a.com/view?id=1", "https://a.com/view?id=12"), 0);
assert(belongs("https://a.com/view?id=1", "https://a.com/view?id=1&p=2") > 0);
assert.equal(belongs("https://b.com/", "https://a.com/"), 0);

// The most specific resource gets the time.
const totals = addTime({ "https://a.com/": 1000 }, ["https://a.com/", "https://a.com/book"], [
  { url: "https://a.com/book/2", start: 0, end: 60000 }, { url: "https://a.com/other", start: 0, end: 30000 }, { url: "https://c.com/", start: 0, end: 5000 }]);
assert.deepEqual(totals, { "https://a.com/": 31000, "https://a.com/book": 60000 });

assert.equal(spent(20000), "under a minute");
assert.equal(spent(12 * 60000), "12m");
assert.equal(spent(65 * 60000), "1h 05m");
assert.deepEqual(byTime({ videos: ["x", "y", "z"] }, { x: 5, y: 9 }), ["y", "x"]);
console.log("usage tests passed");

// ---- Time on a goal's resources by day, for the Goal Shepherd ----
{
  const { goalDays, mergeGoalDays } = require("./static/usage-core.js");
  const at = (y, m, d, h, min = 0) => new Date(y, m - 1, d, h, min).getTime();
  const goals = [{ id: "a", videos: ["https://docs.a.com/guide"] }, { id: "b", videos: ["https://www.youtube.com/watch?v=abc", "https://docs.a.com"] }];
  const spans = [
    { url: "https://docs.a.com/guide/1", start: at(2026, 12, 17, 23, 30), end: at(2026, 12, 18, 0, 45) }, // the more specific resource wins; split at midnight
    { url: "https://youtu.be/abc", start: at(2026, 12, 18, 9), end: at(2026, 12, 18, 9, 10) },
    { url: "https://other.com/", start: at(2026, 12, 18, 9), end: at(2026, 12, 18, 10) },
    { url: "https://youtu.be/abc", start: at(2026, 12, 18, 9), end: at(2026, 12, 18, 9) },
  ];
  const days = goalDays(goals, spans);
  assert.deepEqual(days, { "2026-12-17": { a: 30 * 60000 }, "2026-12-18": { a: 45 * 60000, b: 10 * 60000 } });
  const merged = mergeGoalDays({ days: { "2026-12-18": { a: 60000 } } }, days);
  assert.equal(merged.days["2026-12-18"].a, 45 * 60000 + 60000);
  assert.deepEqual(mergeGoalDays({ days: {}, terminal: { x: { a: 1 } } }, {}).terminal, { x: { a: 1 } }); // the terminals' part is kept
  const long = Object.fromEntries(Array.from({ length: 130 }, (_, i) => [`2026-${String(1 + Math.floor(i / 28)).padStart(2, "0")}-${String(1 + i % 28).padStart(2, "0")}`, { a: 1 }]));
  assert.equal(Object.keys(mergeGoalDays({ days: long }, {}).days).length, 120);
  console.log("goal days tests passed");
}
