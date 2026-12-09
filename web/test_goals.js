// Run with: node web/test_goals.js
const assert = require("node:assert");
const g = require("./static/goals-core.js");

const slot = (day, start, end) => ({ day, start, end });
const used = [slot(1, 600, 660)];

assert.deepEqual(g.drawn(used, 1, 540, 720), slot(1, 540, 600));
assert.deepEqual(g.drawn(used, 1, 720, 540), slot(1, 660, 735));
assert.equal(g.drawn(used, 1, 615, 700), null);
assert.deepEqual(g.drawn(used, 2, 615, 700), slot(2, 615, 705));
assert.deepEqual(g.drawn([], 0, 1439, 1500), slot(0, 1425, 1440));

assert.deepEqual(g.join([slot(1, 540, 600)], slot(1, 600, 660)), [slot(1, 540, 660)]);
assert.equal(g.join([slot(1, 540, 600)], slot(2, 600, 660)).length, 2);

const old = { id: "a", met: true, slots: [slot(1, 600, 660), slot(2, 600, 660)] };
const goals = [old, { id: "b", met: false, slots: [slot(1, 630, 690)] }];
assert.equal(g.taken(goals).length, 1);
assert.deepEqual(g.reopened(goals, old).slots, [slot(2, 600, 660)]);

{
  const { webAddress, resourceLabel } = require("./static/goals-core.js");
  assert.strictEqual(resourceLabel("https://www.youtube.com/watch?v=abc&list=PLx"), "Video abc and playlist PLx");
  assert.strictEqual(resourceLabel("https://www.example.com/"), "All of example.com");
  assert.strictEqual(resourceLabel("https://a.com/x/My%20Book.pdf"), "PDF My Book.pdf on a.com");
  assert.strictEqual(resourceLabel("https://www.youtube.com/@someone"), "");
  assert.strictEqual(resourceLabel("file:///tmp/a.pdf"), "");
  assert.strictEqual(resourceLabel(webAddress(" github.com ")), "All of github.com");
  assert.strictEqual(resourceLabel(webAddress("github")), "");
}
{
  const idle = { id: "i", met: false, inactive: true, slots: [slot(1, 600, 660), slot(2, 600, 660)] };
  const others = [idle, { id: "b", met: false, slots: [slot(1, 630, 690)] }];
  assert.equal(g.taken(others).length, 1);
  assert.deepEqual(g.reopened(others, idle), { ...idle, inactive: false, slots: [slot(2, 600, 660)] });
}
console.log("goal tests passed");
