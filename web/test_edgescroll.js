// Run with: node web/test_edgescroll.js
const assert = require("node:assert");
const { EDGE_SPEED, edgeSpeed } = require("./static/edgescroll.js");

// Still in the middle; faster the nearer an edge, and fastest at it and beyond.
assert.equal(edgeSpeed(400, 0, 800), 0);
assert.ok(edgeSpeed(700, 0, 800) > 0 && edgeSpeed(780, 0, 800) > edgeSpeed(700, 0, 800));
assert.deepEqual([edgeSpeed(800, 0, 800), edgeSpeed(900, 0, 800), edgeSpeed(0, 0, 800)], [EDGE_SPEED, EDGE_SPEED, -EDGE_SPEED]);
assert.equal(edgeSpeed(100, 0, 800), -edgeSpeed(700, 0, 800));
// A short box keeps a still middle.
assert.equal(edgeSpeed(100, 0, 200), 0);
assert.equal(edgeSpeed(5, 10, 10), 0);
console.log("ok");
