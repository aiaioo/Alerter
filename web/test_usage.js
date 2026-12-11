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
