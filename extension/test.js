const assert = require("assert");
const { activeUntil, cleanSettings } = require("./rules.js");
const d = (day, h) => new Date(2026, 11, day, h); // 7 Dec 2026 is a Monday
const work = [{ days: [1], start: "09:00", end: "18:00" }];
const night = [{ days: [1], start: "22:00", end: "06:00" }];
assert.deepStrictEqual(activeUntil(work, d(7, 10)), d(7, 18));
assert.strictEqual(activeUntil(work, d(7, 18)), null);
assert.strictEqual(activeUntil(work, d(8, 10)), null);
assert.deepStrictEqual(activeUntil(night, d(8, 2)), d(8, 6));
assert.strictEqual(activeUntil(night, d(7, 2)), null);
assert.deepStrictEqual(activeUntil([], d(7, 10)), d(8, 0));
assert.deepStrictEqual(cleanSettings({ dailyLimit: -1, windows: [{ days: [1], start: "x", end: "y" }] }), { dailyLimit: 10, windows: [] });
console.log("all tests passed");
