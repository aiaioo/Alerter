// Run with: node web/test_goals.js
const assert = require("node:assert");
const g = require("./static/goals-core.js");

// Goal types: Work unless it is one of the known kinds. The extension keeps no copy of these.
assert.equal(g.typeOf({}), "Work");
assert.equal(g.typeOf({ type: "Health" }), "Health");
assert.equal(g.typeOf({ type: "Nonsense" }), "Work");
for (const type of ["Building", "Creating", "Filing", "Contributing", "Relaxing", "Socializing", "Exploring"]) assert.equal(g.typeOf({ type }), type);
// Goals saved before the renaming keep their type.
for (const [old, now] of [["Build", "Building"], ["Help", "Contributing"], ["Collaborating", "Contributing"], ["Social Cause", "Contributing"], ["Relax", "Relaxing"], ["Relaxation", "Relaxing"], ["Exploration", "Exploring"]]) assert.equal(g.typeOf({ type: old }), now);
assert.deepEqual(g.GOAL_TYPES, ["Work", "Health", "Study", "Research", "Personal", "Building", "Creating", "Filing", "Contributing", "Relaxing", "Socializing", "Exploring"]);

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
assert.deepEqual(g.reopened(goals, old).slots, [slot(1, 600, 630), slot(2, 600, 660)]);

{
  const { webAddress, resourceLabel } = require("./static/goals-core.js");
  assert.strictEqual(resourceLabel("https://www.youtube.com/watch?v=abc&list=PLx"), "Video abc and playlist PLx");
  assert.strictEqual(resourceLabel("https://www.example.com/"), "All of example.com");
  assert.strictEqual(resourceLabel("https://a.com/x/My%20Book.pdf"), "PDF My Book.pdf on a.com");
  assert.strictEqual(resourceLabel("https://www.youtube.com/@someone"), "Channel @someone");
  assert.strictEqual(resourceLabel("https://www.youtube.com/@someone/videos"), "Channel @someone");
  assert.strictEqual(resourceLabel("https://youtube.com/channel/UCabc_123"), "Channel UCabc_123");
  assert.strictEqual(resourceLabel("https://www.youtube.com/c/SomeName"), "Channel SomeName");
  assert.strictEqual(resourceLabel("https://www.youtube.com/user/old"), "Channel old");
  assert.strictEqual(resourceLabel("https://www.youtube.com/"), ""); // the home page is not a resource
  assert.strictEqual(resourceLabel("https://www.youtube.com/feed/subscriptions"), "");
  assert.strictEqual(resourceLabel("file:///tmp/a.pdf"), "");
  // Changes of state are kept as events with the time.
  const { stateChanges, goalState } = require("./static/goals-core.js");
  const at = new Date(Date.UTC(2026, 11, 10, 9, 30));
  const g1 = { id: "a", name: "A", met: false, inactive: true }, g2 = { id: "b", name: "B", met: false, inactive: false };
  assert.strictEqual(goalState(g1), "inactive");
  assert.deepStrictEqual(stateChanges([g1, g2], [g1, g2], at), []);
  const [made] = stateChanges([g2], [g1, g2], at);
  assert.deepStrictEqual([made.id, made.from, made.to, made.at], ["a", null, "inactive", "2026-12-10T09:30:00.000Z"]);
  assert.strictEqual(typeof made.offset, "number");
  assert.deepStrictEqual(stateChanges([g1, g2], [{ ...g1, inactive: false }, { ...g2, met: true }], at).map(e => [e.id, e.from, e.to]), [["a", "inactive", "active"], ["b", "active", "completed"]]);
  assert.deepStrictEqual(stateChanges([g1, g2], [g2], at).map(e => [e.id, e.from, e.to]), [["a", "inactive", "deleted"]]);
  assert.deepStrictEqual(stateChanges([{ ...g2, met: true }], [{ ...g2, met: true, name: "Renamed", slots: [] }], at), []); // not a change of state
  // Websites needed for work are merged into the learning resources.
  const { mergeWork } = require("./static/goals-core.js");
  const plain = { id: "g", videos: ["https://a.com/"] };
  assert.strictEqual(mergeWork(plain), plain);
  assert.deepStrictEqual(mergeWork({ id: "g", videos: ["https://a.com/", "https://b.com/"], work: ["https://b.com/", "https://c.com/"] }), { id: "g", videos: ["https://a.com/", "https://b.com/", "https://c.com/"] });
  assert.deepStrictEqual(mergeWork({ id: "g", work: ["https://c.com/"] }), { id: "g", videos: ["https://c.com/"] });
  assert.deepStrictEqual(mergeWork({ id: "g", work: [] }), { id: "g" });
  assert.strictEqual(resourceLabel(webAddress(" github.com ")), "All of github.com");
  assert.strictEqual(resourceLabel(webAddress("github")), "");
}
{
  const idle = { id: "i", met: false, inactive: true, slots: [slot(1, 600, 660), slot(2, 600, 660)] };
  const others = [idle, { id: "b", met: false, slots: [slot(1, 630, 690)] }];
  assert.equal(g.taken(others).length, 1);
  assert.deepEqual(g.reopened(others, idle), { ...idle, inactive: false, metOn: null, slots: [slot(1, 600, 630), slot(2, 600, 660)] });
}
{
  const family = [{ id: "a", subgoals: ["b"] }, { id: "b", subgoals: ["c"] }, { id: "c" }, { id: "d" }];
  const ids = id => g.subgoalChoices(family, family.find(goal => goal.id === id)).map(goal => goal.id);
  assert.deepEqual(ids("a"), ["b", "c", "d"]);
  assert.deepEqual(ids("c"), ["d"]);
}
{
  const mine = [slot(1, 600, 660)];
  const family = [{ id: "a", subgoals: ["b"], slots: mine }, { id: "b", subgoals: ["c"], slots: [] },
    { id: "c", slots: mine, inactive: true }, { id: "d", slots: [] }];
  assert.equal(g.blocking(family, "c").length, 0);
  assert.equal(g.blocking(family, "d").length, 1);
  assert.deepEqual(g.reopened(family, family[2]).slots, mine);
  const active = family.map(goal => ({ ...goal, inactive: false }));
  const slotsAfter = (list, from, id) => g.detach(list, from, id).map(goal => goal.slots);
  // Both the sub-goal taken away and the one under it give up the shared hour.
  const wider = [slot(1, 540, 660)];
  const three = active.map(goal => goal.id === "b" || goal.id === "c" ? { ...goal, slots: wider } : goal);
  assert.deepEqual(slotsAfter(three, "a", "b"), [mine, [slot(1, 540, 600)], [slot(1, 540, 600)], []]);
  // Still under the top goal by another way, so nothing is cut.
  const twice = three.map(goal => goal.id === "a" ? { ...goal, subgoals: ["b", "c"] } : goal);
  assert.deepEqual(slotsAfter(twice, "a", "b")[2], wider);
  assert.deepEqual(g.beside([slot(1, 600, 720), slot(1, 600, 660), slot(1, 720, 780)]).map(p => [p.lane, p.of]), [[0, 2], [1, 2], [0, 1]]);
}
{
  const idle = { id: "i", inactive: true, slots: [slot(1, 540, 720)] };
  const left = (...used) => g.reopened([idle, { id: "b", slots: used }], idle).slots;
  assert.deepEqual(left(slot(1, 660, 720)), [slot(1, 540, 660)]);
  assert.deepEqual(left(slot(1, 600, 630), slot(1, 690, 780)), [slot(1, 540, 600), slot(1, 630, 690)]);
  assert.deepEqual(left(slot(1, 480, 780)), []);
}
{
  const goal = { estimate: 20, due: "2026-12-18" };
  assert.equal(g.finishText(goal, new Date("2026-12-18T12:00")), "Estimated 20 h · Finish by 18 Dec 2026");
  assert.equal(g.isLate(goal, new Date("2026-12-19T00:00")), true);
  assert.equal(g.isLate({ ...goal, dueTime: "09:00" }, new Date("2026-12-18T12:00")), true);
  assert.equal(g.finishText({}, new Date()), "");
  // Past the deadline, or once met, the buffer's advice is dropped.
  const buffered = { ...goal, buffer: 2 };
  assert.equal(g.finishText(buffered, new Date("2026-12-20T12:00")), "Estimated 20 h · Deadline passed: 18 Dec 2026");
  assert.equal(g.finishText({ ...buffered, met: true }, new Date("2026-12-20T12:00")), "Estimated 20 h · Due 18 Dec 2026");
  assert.equal(g.finishText({ due: "2027-01-02", buffer: 3 }, new Date("2026-12-01T00:00")),
    "Finish by 2 Jan 2027 · 3 days of buffer, so finish the work by 30 Dec 2026");
}
{
  const on = g.track({ slots: [] }, "2026-12-01");
  assert.deepEqual(on.activity, [{ from: "2026-12-01" }]);
  assert.equal(g.track(on, "2026-12-05"), on);
  const off = g.track({ ...on, inactive: true }, "2026-12-03");
  assert.deepEqual(off.activity, [{ from: "2026-12-01", to: "2026-12-03" }]);
  assert.deepEqual(g.track({ ...off, inactive: false }, "2026-12-04").activity, [{ from: "2026-12-01" }]);
  const again = g.track({ ...off, inactive: false }, "2026-12-31");
  assert.deepEqual(again.activity[1], { from: "2026-12-31" });
  assert.equal(g.daysActive(again, "2027-01-01"), 5);
  assert.equal(g.dayKey(new Date(2027, 0, 2)), "2027-01-02");
}
console.log("goal tests passed");

// Paint mode: cells of three hours, the brush replaces other goals, the eraser clears, touching cells merge.
{
  const mk = (id, slots, extra = {}) => ({ id, met: false, inactive: false, slots, ...extra });
  assert.equal(g.cellOf(0), 0);
  assert.equal(g.cellOf(179), 0);
  assert.equal(g.cellOf(180), 1);
  assert.equal(g.cellOf(5000), 7);
  let gs = [mk("a", []), mk("b", [slot(1, 360, 540)], { inactive: true })];
  gs = g.paint(gs, "a", 1, 2);
  gs = g.paint(gs, "a", 1, 3);
  assert.deepEqual(gs[0].slots, [slot(1, 360, 720)]);
  // Painting over another goal takes the cell from it.
  gs = [mk("a", [slot(1, 360, 720)]), mk("b", [])];
  gs = g.paint(gs, "b", 1, 2);
  assert.deepEqual(gs[0].slots, [slot(1, 540, 720)]);
  assert.deepEqual(gs[1].slots, [slot(1, 360, 540)]);
  // An inactive goal becomes active when painted.
  assert.equal(g.paint([mk("c", [], { inactive: true })], "c", 0, 0)[0].inactive, false);
  // The eraser removes the cell from whoever holds it.
  gs = g.erase(gs, 1, 3);
  assert.deepEqual(gs[0].slots, []);
  assert.deepEqual(gs[1].slots, [slot(1, 360, 540)]);
}
console.log("paint ok");

// A folder with no git remote is a resource by its name, and terminal time under that name is credited to it.
{
  const { webAddress, resourceLabel } = require("./static/goals-core.js");
  const { belongs } = require("./static/usage-core.js");
  const kept = webAddress("Folder: My notes #1 @50%?");
  assert.strictEqual(kept, "https://folder.invalid/My%20notes%20%231%20%4050%25%3F"); // as install.sh sends it (test_terminal.py)
  assert.strictEqual(resourceLabel(kept), "Folder My notes #1 @50%?");
  assert.ok(belongs(kept, kept) > 0);
  assert.ok(belongs(webAddress("folder:café & co"), "https://folder.invalid/café%20&%20co") > 0);
  assert.strictEqual(belongs(kept, "https://folder.invalid/other"), 0);
  assert.strictEqual(belongs(webAddress("folder:draft"), "https://folder.invalid/draft-2"), 0);
}
console.log("folder tests passed");
