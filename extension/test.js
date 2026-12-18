const assert = require("assert");
{
  const { goalWindows } = require("./rules.js");
  assert.deepStrictEqual(goalWindows([{ id: "g", slots: [], work: ["https://w.com"] }])[0].videos, ["https://w.com"]);
}
{
  const { goalWindows } = require("./rules.js");
  assert.deepStrictEqual(goalWindows([{ id: "i", inactive: true, slots: [], videos: ["https://v.com"], work: ["https://w.com"] }]), []);
}
// Websites and PDFs: they get past blocked sites and allowed-only lists.
{
  const { excepted, goalWindows, blockedPath, blockingRules } = require("./rules.js");
  const goalHours = goalWindows([{ id: "g", slots: [{ day: 0, start: 0, end: 60 }, { day: 1, start: 0, end: 60 }, { day: 2, start: 0, end: 60 }, { day: 3, start: 0, end: 60 }, { day: 4, start: 0, end: 60 }, { day: 5, start: 0, end: 60 }, { day: 6, start: 0, end: 60 }], videos: ["https://docs.a.com/", "https://b.com/book/", "https://c.com/f.pdf", "https://d.com/view?id=1&utm_source=x"] }]);
  const now = new Date(2026, 11, 7, 12);
  const windows = [{ days: [1], start: "09:00", end: "18:00" }];
  const state = { enabled: true, breaks: [], goalHours, groups: [{ windows, topics: [], sites: ["a.com", "b.com", "c.com", "d.com"] }] };
  const passes = blockingRules(state, now).filter(r => r.action.type === "allow");
  // How the browser reads these filters.
  const passed = url => passes.some(({ condition: { urlFilter } }) => new RegExp("^" + urlFilter.slice(1)
    .replace(/[.?+*()[\]{}$|\\]/g, "\\$&").replace(/\^/g, "([^\\w.%-]|$)")).test(url));
  for (const url of ["https://docs.a.com/x/y", "http://www.b.com/book", "https://b.com/book/2", "https://c.com/f.pdf?page=2", "https://d.com/view?id=1&p=2"]) {
    assert(excepted(state, url) && passed(url) && blockedPath(url, state, now) === null, url);
  }
  {
    // A goal's resources are let through only on the days it has hours.
    const link = "https://docs.a.com/";
    const mondays = goalWindows([{ id: "m", slots: [{ day: 1, start: 540, end: 600 }], videos: [link] }]);
    const st = { enabled: true, breaks: [], goalHours: mondays, groups: [{ windows: [{ days: [1, 2], start: "09:00", end: "18:00" }], topics: [], sites: ["a.com"] }] };
    const mon = new Date(2026, 11, 7, 12), tue = new Date(2026, 11, 8, 12);
    assert(excepted(st, link, mon) && blockingRules(st, mon).some(r => r.action.type === "allow"));
    assert(!excepted(st, link, tue) && !blockingRules(st, tue).some(r => r.action.type === "allow"));
  }
  for (const url of ["https://a.com/", "https://b.com/bookshop", "https://c.com/g.pdf", "https://d.com/view?id=12", "https://evil.com/?u=https://c.com/f.pdf"]) {
    assert(!excepted(state, url) && !passed(url), url);
  }
}
{
  const { videoKeys, excepted, goalWindows, blockedPath, blockingRules } = require("./rules.js");
  const link = "https://www.youtube.com/watch?v=7UJ4CFRGd-U&list=PL221E2BBF13BECF6C";
  assert.deepStrictEqual(videoKeys(link), ["v:7UJ4CFRGd-U", "list:PL221E2BBF13BECF6C"]);
  assert.deepStrictEqual(videoKeys("https://youtu.be/abc?list=RDabc"), ["v:abc"]);
  assert.deepStrictEqual(videoKeys("https://evil.com/watch?v=abc"), []);
  // A channel's pages name it; so do the older forms of its address.
  assert.deepStrictEqual(videoKeys("https://www.youtube.com/@SomeOne/videos"), ["ch:@someone"]);
  assert.deepStrictEqual(videoKeys("https://m.youtube.com/channel/UCabc-1"), ["ch:channel/ucabc-1"]);
  assert.deepStrictEqual(videoKeys("https://www.youtube.com/c/Name"), ["ch:c/name"]);
  assert.deepStrictEqual(videoKeys("https://www.youtube.com/user/old/featured"), ["ch:user/old"]);
  assert.deepStrictEqual(videoKeys("https://evil.com/@someone"), []);
  assert.deepStrictEqual(videoKeys("https://www.youtube.com/feed/subscriptions"), []);
  {
    const { channelsListed, excepted: allowedPage, blockedPath: blocked2, blockingRules: rules2 } = require("./rules.js");
    const chState = { enabled: true, groups: [{ allowOnly: true, allowed: ["a.com"], windows: [{ days: [0, 1, 2, 3, 4, 5, 6], start: "00:00", end: "23:59" }] }],
      goalHours: [{ id: "g", videos: ["https://www.youtube.com/@Creator"], windows: [{ days: [0, 1, 2, 3, 4, 5, 6], start: "00:00", end: "23:59" }] }], goalLimits: {} };
    assert(channelsListed(chState) && !channelsListed({ goalHours: [{ videos: ["https://a.com/"] }] }));
    assert(allowedPage(chState, "https://www.youtube.com/@creator/videos") && allowedPage(chState, "https://youtube.com/@CREATOR"));
    assert(!allowedPage(chState, "https://www.youtube.com/@creatorsfan") && !allowedPage(chState, "https://www.youtube.com/@other"));
    const now2 = new Date(2026, 11, 14, 10, 0);
    assert(rules2(chState, now2).some(r => r.action.type === "allow" && /youtube/.test(r.condition.regexFilter || "") && r.condition.isUrlFilterCaseSensitive === false));
  }
  const goalHours = goalWindows([{ id: "g", slots: [{ day: 0, start: 0, end: 60 }, { day: 1, start: 0, end: 60 }, { day: 2, start: 0, end: 60 }, { day: 3, start: 0, end: 60 }, { day: 4, start: 0, end: 60 }, { day: 5, start: 0, end: 60 }, { day: 6, start: 0, end: 60 }], videos: [link] }]);
  const state = { enabled: true, breaks: [], goalHours, groups: [{ windows: [], sites: [], topics: [], allowOnly: true, allowed: ["a.com"] }] };
  const other = "https://www.youtube.com/watch?v=other&list=PL221E2BBF13BECF6C";
  assert(excepted(state, other) && !excepted(state, "https://www.youtube.com/watch?v=other"));
  const now = new Date(2026, 11, 7, 12);
  state.groups[0].windows = [{ days: [1], start: "09:00", end: "18:00" }];
  assert.strictEqual(blockedPath(other, state, now), null);
  assert(blockedPath("https://www.youtube.com/watch?v=other", state, now));
  const passes = blockingRules(state, now).filter(r => r.action.type === "allow");
  const passed = url => passes.some(r => new RegExp(r.condition.regexFilter).test(url));
  assert(passed(link) && passed(other) && passed("https://youtu.be/7UJ4CFRGd-U"));
  assert(!passed("https://www.youtube.com/watch?v=other"));
}
{
  const { breakUntil, startBreak, blockedSites, longBlock, shortsBlock, videoBlocked } = require("./rules.js");
  const now = new Date(2026, 11, 7, 12);
  const ago = minutes => now.getTime() - minutes * 60000;
  assert.deepStrictEqual(startBreak([], now), [now.getTime()]);
  assert.strictEqual(startBreak([ago(4)], now), null);
  assert.strictEqual(startBreak([60, 50, 40, 30, 20, 10].map(ago), now), null);
  assert(startBreak([60, 50, 40, 30, 20, 10].map(ago), new Date(2026, 11, 8, 12)));
  assert.strictEqual(startBreak([60, 50].map(ago), now, 2), null);
  assert(startBreak([60, 50].map(ago), now, 3));
  assert.strictEqual(startBreak([], now, 0), null);
  assert.strictEqual(require("./rules.js").cleanSettings({ breaksPerDay: 3 }).breaksPerDay, 3);
  assert.strictEqual(require("./rules.js").cleanSettings({ breaksPerDay: -1 }).breaksPerDay, 6);
  assert.strictEqual(require("./rules.js").cleanSettings({ breaksPerDay: 16 }).breaksPerDay, 16);
  assert.strictEqual(require("./rules.js").cleanSettings({ breaksPerDay: 17 }).breaksPerDay, 16);
  const { maxBreaks } = require("./rules.js");
  const win = (days, start, end) => ({ days, start, end });
  const goal = (work, ...windows) => ({ work, windows });
  assert.strictEqual(maxBreaks({}), 16);
  assert.strictEqual(maxBreaks({ goalHours: [goal(true, win([1], "08:00", "20:00"))] }), 24);
  assert.strictEqual(maxBreaks({ goalHours: [goal(true, win([1], "08:00", "20:00")), goal(true, win([1], "10:00", "22:00"))] }), 28);
  assert.strictEqual(maxBreaks({ goalHours: [goal(false, win([1], "08:00", "22:00"))], groups: [{ windows: [win([1], "00:00", "23:59")] }] }), 16);
  assert.strictEqual(maxBreaks({ goalHours: [goal(true, win([1], "22:00", "06:00"))] }), 16);
  const { goalWindows: gw } = require("./rules.js");
  assert.deepStrictEqual(gw([{ id: "a", type: "Work", slots: [] }, { id: "b", type: "Study", slots: [] }, { id: "c", slots: [] }]).map(g => g.work), [true, false, true]);
  assert.deepStrictEqual(gw([{ id: "a", type: "Relax", slots: [] }, { id: "b", type: "Socializing", slots: [] }]).map(g => g.work), [false, false]);
  assert.strictEqual(require("./rules.js").cleanSettings({ breaksPerDay: 24, goalHours: [goal(true, win([1], "08:00", "20:00"))] }).breaksPerDay, 24);
  assert.strictEqual(breakUntil({ breaks: [ago(5)] }, now), null);
  const state = { enabled: true, longLimit: 0, breaks: [], groups: [{ windows: [], sites: [], topics: [] }] };
  assert(longBlock(state, [], "x", now));
  assert.strictEqual(longBlock({ ...state, breaks: [ago(1)] }, [], "x", now), null);
  const spent = { ...state, dailyLimit: 0, seen: [], seenLong: [] };
  assert(shortsBlock(spent, [], "x", now) && videoBlocked(spent, true, "x", now) && videoBlocked(spent, false, "x", now));
  const resting = { ...spent, breaks: [ago(1)] };
  assert.strictEqual(shortsBlock(resting, [], "x", now), null);
  assert(!videoBlocked(resting, true, "x", now) && !videoBlocked(resting, false, "x", now));
  const hours = { ...state, groups: [{ windows: [{ days: [1], start: "09:00", end: "18:00" }], sites: ["a.com"], topics: [] }] };
  assert.deepStrictEqual(blockedSites(hours, now), ["a.com"]);
  assert.deepStrictEqual(blockedSites({ ...hours, breaks: [ago(1)] }, now), []);
}
{
  const { pageKey } = require("./finished.js");
  assert.strictEqual(pageKey("https://www.youtube.com/watch?v=abc&t=9s"), pageKey("https://youtu.be/abc"));
  assert.strictEqual(pageKey("https://www.a.com/post/?utm_source=x#end"), pageKey("https://a.com/post"));
  assert.notStrictEqual(pageKey("https://a.com/?p=1"), pageKey("https://a.com/?p=2"));
}
{
  const { siteOf, cleanDomain } = require("./rules.js");
  for (const origin of ["https://goalshepherd.com", "https://www.goalshepherd.in", "https://minclutter.com"])
    assert.strictEqual(siteOf(origin), "https://minclutter.com");
  assert.strictEqual(siteOf("https://evilgoalshepherd.com"), "https://evilgoalshepherd.com");
  assert.strictEqual(cleanDomain("goalshepherd.com"), "");
}
const { same, MERGE } = require("./sync.js");
assert(same({ a: 1, b: [2] }, { b: [2], a: 1 }) && !same([1], { 0: 1 }));
assert.deepStrictEqual(MERGE.settings(undefined, { dailyLimit: 3, enabled: true }, { dailyLimit: 5 }), { dailyLimit: 5, enabled: true });
assert.deepStrictEqual(MERGE.settings({ dailyLimit: 5, longLimit: 1 }, { dailyLimit: 3, longLimit: 1 }, { dailyLimit: 5, longLimit: 2 }), { dailyLimit: 3, longLimit: 2 });
const [qa, qb, qc] = ["a", "b", "c"].map((url, added) => ({ url, added }));
assert.deepStrictEqual(MERGE.queue([qa, qb], [qb, qc], [qa, qb]), [qc, qb]);
assert.deepStrictEqual(MERGE.queue([qa], [qa], []), []);
assert.deepStrictEqual(MERGE.queue(undefined, [qa], [qb]), [qb, qa]);
const used = (day, ...seen) => ({ day, seen, seenLong: [] });
assert.deepStrictEqual(MERGE.usage(null, used("Tue Dec 08 2026", "x"), used("Tue Dec 08 2026", "y")), used("Tue Dec 08 2026", "y", "x"));
assert.deepStrictEqual(MERGE.usage(null, used("Mon Dec 07 2026", "x"), used("Tue Dec 08 2026")), used("Tue Dec 08 2026"));
const { addSave, goalWindows, allowed, pagePreview, addToQueue, hoursUntil, shelvesHidden, activeTopics, blockedPath, blockingRules, cleanDomain, topSites, blockedSites, autoplayOff, tally, longBlock, shortsBlock, activeUntil, cleanSettings, onTopic } = require("./rules.js");
const d = (day, h) => new Date(2026, 11, day, h); // 7 Dec 2026 is a Monday
const work = [{ days: [1], start: "09:00", end: "18:00" }];
const night = [{ days: [1], start: "22:00", end: "06:00" }];
assert.deepStrictEqual(activeUntil(work, d(7, 10)), d(7, 18));
assert.strictEqual(activeUntil(work, d(7, 18)), null);
assert.strictEqual(activeUntil(work, d(8, 10)), null);
assert.deepStrictEqual(activeUntil(night, d(8, 2)), d(8, 6));
assert.strictEqual(activeUntil(night, d(7, 2)), null);
assert.deepStrictEqual(activeUntil([], d(7, 10)), d(8, 0));
assert.deepStrictEqual(cleanSettings({ dailyLimit: -1, windows: [{ days: [1], start: "x", end: "y" }] }), { longLimit: null, dailyLimit: 10, breaksPerDay: 6, groups: [{ name: "Group 1", windows: [], topics: [], sites: [], keptSites: [], allowOnly: false, allowed: [] }], topicLibrary: [] });
const ai = [{ name: "AI", phrases: ["artificial intelligence"] }];
assert(onTopic("What is AI?", ai));
assert(onTopic("Artificial-Intelligence explained", ai));
assert(!onTopic("Rain sounds for sleep", ai));
assert(onTopic("Anything", []));
const matches = (phrase, title) => onTopic(title, [{ name: phrase, phrases: [] }]);
for (const [a, b] of [
  ["transformer", "Transformers lack this wiring your brain has. We fixed it."],
  ["programming", "How programmers program"], ["code", "Coding for beginners"],
  ["computer", "Computation explained"], ["intelligence", "Intelligent machines"],
  ["LLM", "Why LLMs fail"], ["neural network", "Neural networking"], ["study", "Case studies"],
]) assert(matches(a, b), `${a} should match ${b}`);
assert(!matches("AI", "Aid for rain victims"));
assert(!matches("transformer", "Transport news"));
const { phraseWarning } = require("../web/static/phrases.js");
assert(phraseWarning("how to") && phraseWarning("learning") && phraseWarning("x"));
assert(!phraseWarning("AI") && !phraseWarning("machine learning"));
const rules = { enabled: true, dailyLimit: 1, windows: work };
assert.strictEqual(shortsBlock(rules, [], "a", d(7, 10)).reason, "hours");
assert.strictEqual(shortsBlock(rules, ["a"], "a", d(7, 10)).reason, "hours");
assert.strictEqual(shortsBlock(rules, [], "a", d(7, 20)), null);
assert.strictEqual(shortsBlock(rules, ["a"], "b", d(7, 20)).reason, "budget");
assert.strictEqual(shortsBlock({ ...rules, windows: [] }, [], "a", d(7, 10)), null);
assert.strictEqual(shortsBlock({ ...rules, enabled: false }, ["a"], "b", d(7, 10)), null);
const long = { enabled: true, longLimit: 1 };
assert.strictEqual(longBlock(long, [], "a"), null);
assert.strictEqual(longBlock(long, ["a"], "a"), null);
assert.strictEqual(longBlock(long, ["a"], "b").reason, "long");
assert.strictEqual(longBlock({ ...long, longLimit: null }, ["a"], "b"), null);
assert.strictEqual(longBlock({ ...long, enabled: false }, ["a"], "b"), null);
assert.strictEqual(cleanSettings({ longLimit: 0 }).longLimit, 0);
assert.strictEqual(tally(3, 10), "3 watched, 7 left");
assert.strictEqual(tally(3, 1), "3 watched, 0 left");
assert.strictEqual(tally(3, null), "3 watched, no limit");
const auto = { enabled: true, allowAutoplay: true, windows: work };
assert(autoplayOff(auto, d(7, 10)));
assert(!autoplayOff(auto, d(7, 20)));
assert(autoplayOff({ ...auto, allowAutoplay: false }, d(7, 20)));
assert(!autoplayOff({ ...auto, windows: [] }, d(7, 10)));
assert(!autoplayOff({ ...auto, enabled: false, allowAutoplay: false }, d(7, 10)));
assert.strictEqual(cleanDomain("https://www.Reddit.com/r/x"), "reddit.com");
for (const bad of ["youtube.com", "m.youtube.com", "localhost", "127.0.0.1", "nonsense", ""]) assert.strictEqual(cleanDomain(bad), "");
assert.deepStrictEqual(
  topSites([{ url: "https://a.com/1", visitCount: 2 }, { url: "https://www.a.com/2", visitCount: 3 },
    { url: "https://b.com", visitCount: 9 }]),
  [{ domain: "b.com", visits: 9 }, { domain: "a.com", visits: 5 }]);
const sites = { enabled: true, windows: work, sites: ["a.com"] };
assert.deepStrictEqual(blockedSites(sites, d(7, 10)), ["a.com"]);
assert.deepStrictEqual(blockedSites(sites, d(7, 20)), []);
assert.deepStrictEqual(blockedSites({ ...sites, windows: [] }, d(7, 10)), []);
assert.deepStrictEqual(blockedSites({ ...sites, enabled: false }, d(7, 10)), []);
const [rule] = blockingRules(sites, d(7, 10));
assert.strictEqual(rule.action.redirect.extensionPath, `/blocked.html?reason=site&site=a.com&until=${d(7, 18).getTime()}`);
assert.deepStrictEqual(rule.condition.requestDomains, ["a.com"]);
assert.deepStrictEqual(blockingRules(sites, d(7, 20)), []);
assert(blockedPath("https://www.a.com/page?x=1", sites, d(7, 10)));
assert.strictEqual(blockedPath("https://nota.com/", sites, d(7, 10)), null);
assert.strictEqual(blockedPath("https://a.com/", sites, d(7, 20)), null);
assert.strictEqual(blockedPath("chrome://extensions", sites, d(7, 10)), null);
// Settings saved before grouping become the first group.
const migrated = cleanSettings({ windows: work, topics: ai, sites: ["a.com"] }).groups;
assert.deepStrictEqual(migrated, [{ name: "Group 1", windows: work, topics: ["topic-ai"], sites: ["a.com"], keptSites: [], allowOnly: false, allowed: [] }]);
assert.deepStrictEqual(cleanSettings({ groups: [], sites: ["a.com"] }).groups, []);
// Each group blocks its own sites in its own hours.
const two = { enabled: true, dailyLimit: 1, groups: [
  { name: "Work", windows: work, topics: ai, sites: ["a.com"] },
  { name: "Night", windows: night, topics: [], sites: ["b.com"] }] };
assert.deepStrictEqual(blockedSites(two, d(7, 10)), ["a.com"]);
assert.deepStrictEqual(blockedSites(two, d(7, 23)), ["b.com"]);
assert.deepStrictEqual(activeTopics(two, d(7, 10)), [ai]);
assert.deepStrictEqual(activeTopics(two, d(7, 20)), []);
assert.deepStrictEqual(hoursUntil(two, d(7, 23)), d(8, 6));
assert(shelvesHidden(two, d(7, 10)) && !shelvesHidden(two, d(7, 20)));
assert(shelvesHidden({ enabled: true, groups: [] }, d(7, 20)));
const { windowsOverlap } = require("../web/static/phrases.js");
const slot = (days, start, end) => ({ days, start, end });
assert(windowsOverlap(slot([1], "09:00", "18:00"), slot([1], "17:00", "19:00")));
assert(!windowsOverlap(slot([1], "09:00", "18:00"), slot([1], "18:00", "19:00")));
assert(!windowsOverlap(slot([1], "09:00", "18:00"), slot([2], "09:00", "18:00")));
assert(windowsOverlap(slot([1], "22:00", "06:00"), slot([2], "05:00", "07:00")));
assert(windowsOverlap(slot([6], "22:00", "06:00"), slot([0], "05:00", "07:00")));
const first = addToQueue([], [{ url: "https://a.com/1", title: "One" }, { url: "chrome://x" }, { url: "javascript:alert(1)" }], 1);
assert.deepStrictEqual(first, [{ url: "https://a.com/1", title: "One", added: 1 }]);
const next = addToQueue(first, [{ url: "https://a.com/1" }, { url: "https://b.com/" }], 2);
assert.deepStrictEqual(next.map(i => [i.url, i.title, i.added]), [["https://b.com/", "https://b.com/", 2], ["https://a.com/1", "One", 1]]);
assert(blockedPath("https://a.com/x?y=1", sites, d(7, 10)).endsWith("#https://a.com/x?y=1"));
assert.strictEqual(blockingRules(sites, d(7, 10), "ext://id/")[0].action.redirect.regexSubstitution,
  `ext://id/blocked.html?reason=site&site=a.com&until=${d(7, 18).getTime()}#\\0`);
assert.deepStrictEqual(
  pagePreview('<title>A &amp; B</title><meta content="/p.png?a=1&amp;b=2" property="og:image">', "https://a.com/x"),
  { image: "https://a.com/p.png?a=1&b=2", title: "A & B", description: "" });
assert.strictEqual(pagePreview('<meta name="description" content="About &amp; more"><meta property="og:image" content="/i.png">', "https://a.com").description, "About & more");
assert.strictEqual(pagePreview('<meta property="og:image" content="http://a.com/p.png">', "https://a.com").image, "");
// A goal's limits add to the groups' during its hours, and only then.
const goalHours = goalWindows([{ id: "g", slots: [{ day: 1, start: 600, end: 720 }] },
  { id: "done", met: true, slots: [{ day: 1, start: 0, end: 1440 }] }]);
assert.deepStrictEqual(goalHours, [{ id: "g", work: true, windows: [{ days: [1], start: "10:00", end: "12:00" }] }]);
const spanish = [{ name: "Spanish", phrases: [] }];
const withGoal = { ...two, goalHours, goalLimits: { g: { topics: spanish, sites: ["c.com"] } } };
assert.deepStrictEqual(blockedSites(withGoal, d(7, 11)), ["a.com", "c.com"]);
assert.deepStrictEqual(blockedSites(withGoal, d(7, 13)), ["a.com"]);
assert.deepStrictEqual(activeTopics(withGoal, d(7, 11)), [ai, spanish]);
assert(allowed("AI in Spanish", activeTopics(withGoal, d(7, 11))));
assert(!allowed("What is AI?", activeTopics(withGoal, d(7, 11))));
const goalOnly = { enabled: true, dailyLimit: 1, groups: [], goalHours, goalLimits: withGoal.goalLimits };
assert.strictEqual(shortsBlock(goalOnly, [], "a", d(7, 11)).reason, "hours");
assert.strictEqual(shortsBlock(goalOnly, [], "a", d(7, 13)), null);
assert(shelvesHidden(goalOnly, d(7, 13))); // no group hours: still hidden all day
assert.strictEqual(shortsBlock({ ...goalOnly, goalLimits: {} }, [], "a", d(7, 11)), null);
assert(!("goalLimits" in cleanSettings({})));
assert.deepStrictEqual(cleanSettings({ goalLimits: { g: { sites: ["https://www.c.com/x"] } } }).goalLimits,
  { g: { topics: [], sites: ["c.com"], keptSites: [], allowOnly: false, allowed: [] } });
// Allowing only listed sites: everything else is blocked during the group's hours.
const only = { enabled: true, windows: work, sites: ["x.com"], allowOnly: true, allowed: ["a.com", "youtube.com"] };
const asGroup = { enabled: true, groups: [{ name: "W", topics: [], ...only }] };
for (const url of ["https://a.com/", "https://docs.a.com/", "https://www.youtube.com/", "http://localhost:8000/", "https://minclutter.com/"])
  assert.strictEqual(blockedPath(url, asGroup, d(7, 10)), null, url);
assert(blockedPath("https://x.com/", asGroup, d(7, 10)).includes("reason=only"));
assert.strictEqual(blockedPath("https://x.com/", asGroup, d(7, 20)), null);
assert.strictEqual(blockedPath("https://x.com/", { ...asGroup, enabled: false }, d(7, 10)), null);
assert.deepStrictEqual(blockingRules({ enabled: true, groups: [{ ...asGroup.groups[0], allowed: [] }] }, d(7, 10)), []);
assert.strictEqual(blockingRules(asGroup, d(7, 10), "ext://id/")[0].condition.regexFilter, "^https?://.*");
// A goal's allowed list narrows further, and other groups' blocked sites stay blocked.
const both = { ...asGroup, goalHours, goalLimits: { g: { allowOnly: true, allowed: ["a.com", "b.com"] } } };
assert.strictEqual(blockedPath("https://a.com/", both, d(7, 11)), null);
assert(blockedPath("https://b.com/", both, d(7, 11)) && blockedPath("https://youtube.com/", both, d(7, 11)));
assert(blockedPath("https://a.com/", { ...both, groups: [...both.groups, { name: "N", windows: work, topics: [], sites: ["a.com"] }] }, d(7, 11)));
assert.deepStrictEqual(cleanSettings({ groups: [{ allowOnly: true, allowed: ["https://m.youtube.com/x", "minclutter.com"] }] }).groups[0].allowed, ["m.youtube.com"]);
// Topics are shared objects: same-named ones merge, and groups and goals hold ids.
const shared = cleanSettings({ groups: [{ topics: ai }, { topics: [{ name: "ai", phrases: ["LLM"] }] }],
  goalLimits: { g: { topics: ai } } });
assert.deepStrictEqual(shared.topicLibrary, [{ id: "topic-ai", name: "AI", phrases: ["artificial intelligence", "LLM"] }]);
assert.deepStrictEqual([...shared.groups, shared.goalLimits.g].map(g => g.topics), [["topic-ai"], ["topic-ai"], ["topic-ai"]]);
assert.deepStrictEqual(cleanSettings(shared), shared);
assert.deepStrictEqual(activeTopics({ ...shared, enabled: true, goalHours }, d(7, 11)), [
  [shared.topicLibrary[0], shared.topicLibrary[0]], [shared.topicLibrary[0]]]);
// A deleted topic's id is dropped; one that no group uses is kept.
const unused = cleanSettings({ topicLibrary: [{ id: "x", name: "Art", phrases: [] }], groups: [{ topics: ["gone"] }] });
assert.deepStrictEqual([unused.groups[0].topics, unused.topicLibrary.length], [[], 1]);
console.log("all tests passed");

// Hover previews: off in restricted hours or under a long-video budget.
{
  const { previewsOff } = require("./rules.js");
  const hours = { enabled: true, longLimit: null, groups: [{ windows: [{ days: [1], start: "09:00", end: "17:00" }], topics: [], sites: [] }] };
  const monday = new Date(2026, 11, 7, 10), sunday = new Date(2026, 11, 6, 10);
  assert(previewsOff(hours, monday));
  assert(!previewsOff(hours, sunday));
  assert(previewsOff({ ...hours, longLimit: 3 }, sunday));
  assert(!previewsOff({ ...hours, enabled: false }, monday));
}

// Videos off YouTube share the budgets.
{
  const { isShort, videoBlocked } = require("./rules.js");
  assert(isShort(30, false) && isShort(900, true) && !isShort(181, false) && !isShort(Infinity, false));
  const state = { enabled: true, groups: [], dailyLimit: 1, longLimit: null, seen: ["a"], seenLong: ["b"] };
  assert(videoBlocked(state, true, "c") && !videoBlocked(state, true, "a"));
  assert(!videoBlocked(state, false, "c"));
  assert(videoBlocked({ ...state, longLimit: 1 }, false, "c"));
  assert(!videoBlocked({ ...state, enabled: false }, true, "c"));
}

const DAY = 24 * 60 * 60 * 1000;
const src = { reason: "site", site: "x.com" };
assert.deepStrictEqual(addSave([], src, 1e12), [{ time: 1e12, ...src }]);
assert.deepStrictEqual(addSave([], {}, 1e12), [{ time: 1e12, reason: "", site: "" }]);
assert.strictEqual(addSave([1e12], src, 1e12 + 1000), null);
assert.strictEqual(addSave([{ time: 1e12, ...src }], src, 1e12 + 1000), null);
assert.deepStrictEqual(addSave([1e12 - 731 * DAY, 1e12 - 10000], src, 1e12), [1e12 - 10000, { time: 1e12, ...src }]);
const sv = (time, site = "a.com") => ({ time, reason: "site", site });
assert.deepStrictEqual(MERGE.saves(undefined, [3, sv(5)], [1, sv(3)]), [1, sv(3), sv(5)]);
assert.deepStrictEqual(MERGE.saves(undefined, [1, sv(800 * DAY)], []), [sv(800 * DAY)]);

// Saves go up by month, and only the months that changed.
(async () => {
  const { syncSaves } = require("./sync.js");
  const stored = { saves: [{ time: Date.UTC(2026, 10, 5), reason: "site", site: "a.com" }, { time: Date.UTC(2026, 11, 2), reason: "", site: "" }] };
  const api = { storage: { local: {
    get: async keys => (typeof keys === "string" ? [keys] : Array.isArray(keys) ? keys : Object.keys(keys))
      .reduce((o, k) => ({ ...o, [k]: stored[k] ?? (keys[k] ?? undefined) }), {}),
    set: async values => Object.assign(stored, values) } } };
  const server = {};
  const calls = [];
  globalThis.fetch = async (url, { method = "GET", body } = {}) => {
    const key = url.split("/api/data/")[1];
    calls.push(`${method} ${key}`);
    if (method === "PUT") {
      const { value, version } = JSON.parse(body);
      if ((server[key]?.version || 0) !== version) return { status: 409, ok: false };
      server[key] = { value, version: version + 1 };
      return { ok: true, status: 200, json: async () => ({ version: version + 1 }) };
    }
    return { ok: true, status: 200, json: async () => server[key] };
  };
  const account = { base: "http://x", token: "t" };
  const versions = () => Object.fromEntries(Object.entries(server).map(([k, d]) => [k, { value: null, version: d.version }]));
  await syncSaves(api, account, versions());
  assert.deepStrictEqual(calls.sort(), ["PUT saves-2026-11", "PUT saves-2026-12"]);
  calls.length = 0;
  await syncSaves(api, account, versions());
  assert.deepStrictEqual(calls, []); // nothing changed: nothing sent
  stored.saves.push({ time: Date.UTC(2026, 11, 3), reason: "only", site: "b.com" });
  await syncSaves(api, account, versions());
  assert.deepStrictEqual(calls, ["PUT saves-2026-12"]); // only the month that changed
  // Another device's save in November comes down; December is not fetched.
  calls.length = 0;
  server["saves-2026-11"] = { value: [...server["saves-2026-11"].value, { time: Date.UTC(2026, 10, 9), reason: "", site: "" }], version: 2 };
  await syncSaves(api, account, versions());
  assert.deepStrictEqual(calls, ["GET saves-2026-11"]);
  assert.strictEqual(stored.saves.length, 4);
})().then(() => console.log("saves sync passed"));
assert.deepStrictEqual(MERGE.breaks(undefined, [1, 400 * DAY], [2]), [1, 2, 400 * DAY]);
assert.deepStrictEqual(MERGE.breaks(undefined, [1, 800 * DAY], []), [800 * DAY]);

// Google Calendar events.
const { READER, parseChip, pruneGcal, calendarWeekUrls, cleanDetails, hasDetails, needsDetails, detailsUnread, eventSignature } = require("./rules.js");
assert.deepStrictEqual(parseChip("10am to 11:30am, Team standup, Work, No location, December 9, 2026", "2025"), { title: "Team standup", date: "2026-12-09", time: "10:00", length: 90 });
assert.deepStrictEqual(parseChip("9 – 10:30pm, Dinner, Home, 9 December", "2026"), { title: "Dinner", date: "2026-12-09", time: "21:00", length: 90 });
assert.strictEqual(parseChip("11 – 1pm, Lunch, December 9", "2026").time, "11:00");
assert.deepStrictEqual(parseChip("2:30pmTechnical Phone Interview - Senior Staff AI Scientist – Business Intelligence - Cohan Sujay Carlos2:30pm to 3:45pm, December 11, 2026", "2026"),
  { title: "Technical Phone Interview - Senior Staff AI Scientist – Business Intelligence - Cohan Sujay Carlos", date: "2026-12-11", time: "14:30", length: 75 }); // joined with nothing between
assert.deepStrictEqual(parseChip("12pmSomik Raha's Birthday12pm, December 12, 2026", "2026"), { title: "Somik Raha's Birthday", date: "2026-12-12", time: "12:00", length: 60 });
assert.deepStrictEqual(parseChip("22 December 2026 at 11pm to 23 December 2026 at 12am, Interview with Pat Example https://www.linkedin.com/in/pat-example/, Sam Organiser, Location: Zoom URL: https://example.zoom.us/j/1234567890, Interview with Pat Example11pm, Zoom URL", "2026"),
  { title: "Interview with Pat Example https://www.linkedin.com/in/pat-example/", date: "2026-12-22", time: "23:00", length: 60 });
assert.strictEqual(parseChip("22 December 2026 at 11pm to 23 December 2026 at 12am, (No title), Cohan", "2026"), null);
assert.strictEqual(parseChip("(No title), All day, December 10, 2026", "2026"), null);
assert.strictEqual(parseChip("No title, 1pm to 1:30pm, July 17, 2027", "2027"), null); // without the brackets
assert.deepStrictEqual(parseChip("11:30pmPat Example27 December 2026 at 11:30pm to 28 December 2026 at 12:30am", "2026"), { title: "Pat Example", date: "2026-12-27", time: "23:30", length: 60 });
{
  const { dayIn, visibleDays, missingEvents } = require("./rules.js");
  assert.strictEqual(dayIn("Google Calendar - Week of 7 December 2026", "2025"), "2026-12-07");
  assert.strictEqual(dayIn("Wednesday, December 9", "2026"), "2026-12-09");
  assert.deepStrictEqual(visibleDays("/calendar/u/0/r/week/2026/12/9", "Google Calendar - Week of 7 December 2026", "2026"), { from: "2026-12-07", to: "2026-12-13" });
  assert.deepStrictEqual(visibleDays("/calendar/u/0/r/day/2026/12/9", "Google Calendar - Wednesday, 9 December 2026", "2026"), { from: "2026-12-09", to: "2026-12-09" });
  assert.strictEqual(visibleDays("/calendar/u/0/r/month/2026/12", "Google Calendar - December 2026", "2026"), null);
  assert.strictEqual(visibleDays("/calendar/u/0/r/week/2026/12/9", "Google Calendar", "2026"), null); // can't tell the days
  assert.strictEqual(visibleDays("/calendar/u/0/r/week/2026/12/9", "Google Calendar - Wednesday, 9 December 2026", "2026"), null); // not a week's title
  const ev = (title, date, time = "10:00", extra = {}) => ({ title, date, time, length: 60, ...extra });
  const stored = { a: ev("A", "2026-12-08"), b: ev("B", "2026-12-09"), c: ev("C", "2026-12-20"), d: ev("D", "2026-12-09", "", { u: "/calendar/u/1" }), e: ev("E", "2026-12-10", "10:00", { gone: 1 }), f: ev("F", "2026-12-10", "") };
  const range = { from: "2026-12-07", to: "2026-12-13" };
  assert.deepStrictEqual(missingEvents(stored, { a: ev("A", "2026-12-08") }, range, "/calendar/u/0", false), ["b", "f"]); // c is out of range, d another account, e already gone
  assert.deepStrictEqual(missingEvents(stored, { a: ev("A", "2026-12-08") }, range, "/calendar/u/0", true), ["b"]); // all-day ones can't be judged
  assert.deepStrictEqual(missingEvents({ old: ev("A", "2026-12-08") }, { new1: ev("A", "2026-12-08") }, range, "/calendar/u/0", false), []); // same event, newer key
}
assert.strictEqual(parseChip("10:30am, May 1, 2027", "2027"), null); // a time and no name
assert.strictEqual(parseChip("10:30am May 1, 2027", "2027"), null);
assert.strictEqual(parseChip("Sam from History Classtask: Sam from History Class, January 23, 2027", "2027").title, "Sam from History Class");
assert.strictEqual(parseChip("Sreeram's birthdayAll day, December 10, 2026", "2026").title, "Sreeram's birthday"); // no space between
assert.deepStrictEqual(parseChip("Birthday, All day, December 10", "2026"), { title: "Birthday", date: "2026-12-10", time: "", length: 60 });
assert.strictEqual(parseChip("Lunch, 12pm", "2026"), null); // no day: not guessed
assert.strictEqual(parseChip("10am to 11am, December 9", "2026"), null); // no title
const ev = (title, seen, date = "2026-12-09") => ({ title, date, time: "10:00", length: 30, seen });
assert.deepStrictEqual(MERGE.gcal(null, { a: ev("new", 2), b: ev("b", 1) }, { a: ev("old", 1), c: ev("c", 1) }), { a: ev("new", 2), b: ev("b", 1), c: ev("c", 1) });
assert.deepStrictEqual(Object.keys(pruneGcal({ old: ev("x", 1, "2026-12-01"), now: ev("y", 1) }, Date.UTC(2026, 11, 9))), ["now"]);
assert.deepStrictEqual(calendarWeekUrls("https://calendar.google.com/calendar/u/1/r/month/2026/12", new Date(2026, 11, 30), 90).slice(0, 2),
  ["https://calendar.google.com/calendar/u/1/r/week/2026/12/30", "https://calendar.google.com/calendar/u/1/r/week/2027/1/6"]);
assert.strictEqual(calendarWeekUrls("https://calendar.google.com/calendar/r", new Date(2026, 11, 9), 90).length, 13);
assert(calendarWeekUrls("https://calendar.google.com/calendar/r", new Date(2026, 11, 9))[0].includes("/calendar/r/week/2026/12/9"));

{
  const { unwrapLink, videoLinksIn } = require("./rules.js");
  const zoom = "https://example.zoom.us/j/1234567890?pwd=abc123";
  assert.strictEqual(unwrapLink(`https://www.google.com/url?q=${encodeURIComponent(zoom)}&sa=D`), zoom);
  assert.strictEqual(unwrapLink("https://example.com/x"), "https://example.com/x");
  assert.deepStrictEqual(videoLinksIn(`<a href="${zoom.replace("?", "?a=1&amp;")}">Join</a> "x":"https:\\/\\/meet.google.com\\/abc-defg-hij" https://zoom.us/`),
    [zoom.replace("?", "?a=1&"), "https://meet.google.com/abc-defg-hij"]);
  assert(!hasDetails(cleanDetails({ links: ["https://meet.google.com/calendarsettings"] })));
assert.deepStrictEqual(cleanDetails({ links: ["https://meet.google.com/abc-defg-hij?authuser=0&hs=1", "https://meet.google.com/abc-defg-hij"] }).links, ["https://meet.google.com/abc-defg-hij"]);
assert.deepStrictEqual(cleanDetails({ guests: [{ email: "a@x.com", name: "a@x.com *Organiser" }, { email: "b@x.com", name: "Bo Lee *" }, { email: "c@x.com", name: "Cy" }] }).guests,
  [{ email: "a@x.com", name: "" }, { email: "b@x.com", name: "Bo Lee" }, { email: "c@x.com", name: "Cy" }]);
assert(hasDetails(cleanDetails({ links: ["https://meet.google.com/abc-defg-hij"] })));
assert(hasDetails(cleanDetails({ links: [unwrapLink(`https://www.google.com/url?q=${encodeURIComponent(zoom)}`)] })));
}
{
  const { guestsInText } = require("./rules.js");
  const page = "Phone Interview\nFriday, 11 December⋅2:30 – 3:45pm\nJoin Zoom Meeting\n3 guests\n2 yes, 1 maybe\nTest Person\npat.one@example.com\nsam.two@example.com\nGlider link - https://example.com/test/1\nWrite to boss@example.com";
  assert.deepStrictEqual(guestsInText(page), [{ email: "pat.one@example.com", name: "" }, { email: "sam.two@example.com", name: "" }]);
  assert.deepStrictEqual(guestsInText("2 guests\nAnn Lee\nann@x.com\nBo\nbo@x.com\nhi c@x.com"), [{ email: "ann@x.com", name: "" }, { email: "bo@x.com", name: "" }]);
  assert.deepStrictEqual(guestsInText("No guests here\na@b.com"), []);
}
const dirty = cleanDetails({ location: " Room 4 ", description: "x".repeat(2000), guests: [{ email: "A@B.com", name: "Ann" }, { email: "a@b.com" }, { email: "nope" }],
  links: ["https://meet.google.com/abc-defg-hij", "http://zoom.us/j/1", "https://evil.example/x", "javascript:alert(1)"] });
assert.deepStrictEqual([dirty.location, dirty.description.length, dirty.guests, dirty.links], ["Room 4", 800, [{ email: "a@b.com", name: "Ann" }], ["https://meet.google.com/abc-defg-hij"]]);
assert(!hasDetails(cleanDetails({})) && hasDetails(dirty));
const base = { title: "T", date: "2026-12-10", time: "10:00", length: 30, eid: "e1" };
assert(needsDetails(base, "2026-12-09"));
assert(!needsDetails({ ...base, eid: "" }, "2026-12-09")); // no page to open
assert(!needsDetails({ ...base, gone: 1 }, "2026-12-09")); // deleted
assert(needsDetails({ ...base, time: "" }, "2026-12-09")); // all-day, never read
assert(!needsDetails({ ...base, time: "", details: null, detailsAt: 1000, detailsVer: READER - 1, detailsFor: "old" }, "2026-12-09", 9 * DAY)); // all-day, read once: not again
assert(!needsDetails(base, "2026-12-11")); // past
assert(!needsDetails({ ...base, details: { location: "x" }, detailsVer: READER, detailsFor: eventSignature(base) }, "2026-12-09"));
assert(needsDetails({ ...base, details: { location: "x" }, detailsVer: READER - 1, detailsFor: eventSignature(base) }, "2026-12-09")); // read by an older reader
assert(needsDetails({ ...base, title: "Changed", details: {}, detailsFor: eventSignature(base) }, "2026-12-09")); // changed since
assert(!needsDetails({ ...base, details: null, detailsAt: 1000, detailsVer: READER, detailsFor: eventSignature(base) }, "2026-12-09", 2000)); // blank, tried lately
assert(needsDetails({ ...base, details: null, detailsAt: 1000, detailsVer: READER - 1, detailsFor: eventSignature(base) }, "2026-12-09", 2000)); // blank, read by an older reader
assert(needsDetails({ ...base, details: null, detailsAt: 1000, detailsVer: READER, detailsFor: eventSignature(base) }, "2026-12-09", 8 * DAY)); // blank, a week on
// A page that gives nothing is left alone afterwards, whatever made it due: else it is reopened every minute.
for (const due of [base, { ...base, details: null, detailsAt: 1000, detailsVer: READER, detailsFor: eventSignature(base) },
  { ...base, details: { location: "x" }, detailsAt: 1000, detailsVer: READER - 1, detailsFor: eventSignature(base) }]) {
  assert(needsDetails(due, "2026-12-09", 8 * DAY));
  assert(!needsDetails(detailsUnread(due, 8 * DAY), "2026-12-09", 8 * DAY + 60000));
}
assert.deepStrictEqual(detailsUnread({ ...base, details: { location: "x" }, detailsFor: eventSignature(base) }).details, { location: "x" });
assert.strictEqual(detailsUnread({ ...base, details: { location: "x" }, detailsFor: "old" }).details, null);
for (const text of ["Diwali All day, Holidays, December 12, 2026", "Diwali, All day, December 12, 2026", "All day, Diwali, December 12, 2026"])
  assert.strictEqual(parseChip(text, "2026").title, "Diwali", text);
{
  // The extension keeps one copy of the website's code, for sounding alarms; it has none of the
  // routine, goals or calendar logic, which the website applies before sending the alarms.
  const fs = require("fs");
  assert.strictEqual(fs.readFileSync("./playback-core.js", "utf8"), fs.readFileSync("../web/static/playback-core.js", "utf8"), "playback-core.js is out of step with web/static");
  for (const gone of ["routine-core.js", "plan-core.js"]) assert(!fs.existsSync(`./${gone}`), `${gone} should not be in the extension`);
  Object.assign(globalThis, require("./playback-core.js"));
  const { fetchInstructions } = require("./instructions.js");
  const account = { base: "https://example.com", token: "t" };
  const asking = (reply, log) => (who, path) => { log.push([who, path]); return Promise.resolve(reply); };
  const answer = body => ({ ok: true, status: 200, json: async () => body });
  const log = [];
  const sent = { version: 1, through: "2026-12-15", alarms: [{ date: "2026-12-14", id: "wake", at: 360, text: "Up", sound: "voice" }], locks: [], voice: "" };
  const checks = Promise.all([
    // It asks for the user's own date, and plays whatever it is given.
    fetchInstructions(account, new Date(2026, 11, 14, 23, 30), asking(answer({ instructions: sent }), log)).then(got => {
      assert.deepStrictEqual(got, sent);
      assert.deepStrictEqual(log, [[account, "/api/alarms?date=2026-12-14"]]);
    }),
    fetchInstructions(account, new Date(2026, 11, 14), asking(answer({ instructions: null }), [])).then(got => assert.strictEqual(got, null)), // alarms are off
    fetchInstructions(account, new Date(2026, 11, 14), asking({ ok: false, status: 500 }, [])).then(() => assert.fail("should throw"), e => assert(/500/.test(e.message))),
  ]);
  const { alarmsDue } = require("./alarmsound.js");
  // Alarms from a Shepherd the extension has never heard of are played like any other.
  const unknown = { date: "2026-12-14", id: "study 3 focus", at: 600, text: "Focus", sound: "voice", quiet: true, brandNew: { x: 1 } };
  const [due] = alarmsDue({ alarms: [unknown] }, {}, new Date(2026, 11, 14, 10, 0)).due;
  assert.deepStrictEqual(due, unknown);
  checks.then(() => console.log("extension instruction tests passed"));
}
{
  const { alarmsDue } = require("./alarmsound.js");
  const instructions = { alarms: [{ date: "2026-12-14", id: "a", at: 400 }, { date: "2026-12-14", id: "b", at: 500 }, { date: "2026-12-15", id: "c", at: 400 }] };
  let r = alarmsDue(instructions, {}, new Date(2026, 11, 14, 6, 41)); // 401 minutes
  assert.deepStrictEqual(r.due.map(a => a.id), ["a"]);
  assert.deepStrictEqual(alarmsDue(instructions, r.sounded, new Date(2026, 11, 14, 6, 42)).due, []); // once only
  assert.deepStrictEqual(alarmsDue(instructions, {}, new Date(2026, 11, 14, 6, 44)).due, []); // too late
  assert.deepStrictEqual(Object.keys(alarmsDue(instructions, { "2026-12-01|x": "old" }, new Date(2026, 11, 14, 6, 41)).sounded), ["2026-12-14|a"]);
}
console.log("alarm sound tests passed");
{
  const { ringsAgain } = require("./alarmsound.js");
  assert(ringsAgain(1000, 1000 + 599000));
  assert(!ringsAgain(1000, 1000 + 600000)); // the 10-minute cap
}
console.log("ring tests passed");
{
  const { lockNow } = require("./morninglock.js");
  const instructions = { locks: [{ date: "2026-12-14", from: 330, until: 405 }] };
  const at = (h, m) => new Date(2026, 11, 14, h, m);
  assert.strictEqual(lockNow(instructions, ["x.com"], at(5, 29)), null); // before waking
  const on = lockNow(instructions, ["x.com"], at(5, 30));
  assert.strictEqual(on.until, at(6, 45).getTime());
  assert.deepStrictEqual(on.hosts, ["x.com"]);
  assert.strictEqual(lockNow(instructions, [], at(6, 45)), null); // steps over
  assert(lockNow(instructions, [], at(6, 44))); // still on until then
  // The lock blocks every other page, whatever else is allowed, and keeps the site open.
  const { blockingRules, blockedPath } = require("./rules.js");
  const state = { enabled: false, morningLock: on };
  const rules = blockingRules(state, at(6, 0));
  assert.strictEqual(rules.length, 1);
  assert.strictEqual(rules[0].priority, 3);
  assert(rules[0].condition.excludedRequestDomains.includes("x.com"));
  assert(blockedPath("https://news.example.com/a", state, at(6, 0)).startsWith("/blocked.html?reason=morning"));
  assert.strictEqual(blockedPath("https://x.com/shepherds/", state, at(6, 0)), null);
  assert.strictEqual(blockedPath("https://news.example.com/a", state, at(7, 0)), null); // after it ends
}
console.log("lock tests passed");
{
  const { withLine } = require("./alarmsound.js");
  // A new alarm's popup takes the place of the earlier one; an old unanswered one starts afresh.
  let popup = withLine(null, "Wake up!", 1000);
  assert.deepStrictEqual(popup, { lines: ["Wake up!"], ids: [], after: [], at: 1000 });
  popup = withLine(popup, "Brush your teeth.", 2000, "2026-12-10 stage0");
  assert.deepStrictEqual(popup.lines, ["Brush your teeth."]);
  assert.deepStrictEqual(popup.ids, ["2026-12-10 stage0"]); // for telling the site it was heard
  // What an alarm says once it is heard goes with it.
  const charging = withLine(popup, "Charge your devices.", 3000, "2026-12-10 sleepBefore0", "You don't have to respond to the rest.");
  assert.deepStrictEqual(charging.after, ["You don't have to respond to the rest."]);
  assert.deepStrictEqual(withLine(popup, "Later", 2000 + 600000).lines, ["Later"]);
  assert.deepStrictEqual(withLine(charging, "Bed.", 4000).ids, ["2026-12-10 stage0", "2026-12-10 sleepBefore0"]); // still answered
}
{
  const { shepherdTarget, wakingUp } = require("./alarmsound.js");
  assert(wakingUp({ id: "wake" }) && wakingUp({ id: "stage3" }));
  assert(!wakingUp({ id: "bed" }) && !wakingUp({ id: "abc 0 warn" }));
  const tab = (url, active = false, id = 1) => ({ id, url, active, windowId: 1 });
  let t = shepherdTarget([tab("https://goalshepherd.com/goals/", true)], "https://goalshepherd.com", "https://minclutter.com");
  assert.strictEqual(t.url, "https://goalshepherd.com/shepherds/");
  t = shepherdTarget([tab("https://goalshepherd.com/plan/", true, 1), tab("https://goalshepherd.com/shepherds/", false, 2)], null, null);
  assert.strictEqual(t.tab.id, 2);
  assert.deepStrictEqual(shepherdTarget([], "https://goalshepherd.com", "https://minclutter.com"), { url: "https://goalshepherd.com/shepherds/" });
  assert.strictEqual(shepherdTarget([], null, null), null);
}
console.log("popup tests passed");

// Signed out, nothing sounds from the extension.
{
  const { soundDueAlarms } = require("./alarmsound.js");
  const instructions = { through: "2026-12-15", alarms: [{ date: "2026-12-14", id: "a", at: 400, text: "x", sound: "none" }] };
  const run = async state => {
    const store = { ...state };
    const api = { storage: { local: { get: async () => store, set: async o => Object.assign(store, o) } } };
    await soundDueAlarms(api, new Date(2026, 11, 14, 6, 41)).catch(() => {});
    return store.soundedAlarms;
  };
  (async () => {
    assert(await run({ instructions, account: { token: "t" } }), "signed in: it sounds");
    assert.strictEqual(await run({ instructions, account: { token: null } }), undefined);
    // Another device is named to sound them: silent while that answer is recent, not once it is old.
    const at = new Date(2026, 11, 14, 6, 41).getTime(), token = { token: "t" };
    assert.strictEqual(await run({ instructions, account: token, alerter: { mine: false, devices: 2, at: at - 60 * 60000 } }), undefined);
    assert(await run({ instructions, account: token, alerter: { mine: false, devices: 2, at: at - 3 * 60 * 60000 } }), "old answer: it sounds");
    assert(await run({ instructions, account: token, alerter: { mine: true, devices: 2, at: at - 60000 } }), "chosen: it sounds");
    assert.strictEqual(await run({ instructions }), undefined);
    console.log("signed-out alarm tests passed");
  })().catch(e => { console.error(e); process.exit(1); });
}

// Two runs at once (the script starting and the minute's tick) sound an alarm once.
{
  const { soundDueAlarms } = require("./alarmsound.js");
  const instructions = { alarms: [{ date: "2026-12-11", id: "event x 14:30", at: 860, text: "Interview starts in 10 minutes", sound: "none" }] };
  const store = { instructions, account: { token: "t" } };
  let announced = 0;
  const lag = () => new Promise(r => setTimeout(r, Math.random() * 5));
  const api = { storage: { local: { get: async () => { await lag(); return { ...store }; }, set: async o => { if (o.alarmPopup) announced++; await lag(); Object.assign(store, o); }, remove: async () => {} } },
    tabs: { query: async () => [{ url: "https://x.com" }] }, windows: { create: async () => {} }, alarms: { create() {}, clear() {} }, action: { setBadgeText() {}, setBadgeBackgroundColor() {} } };
  (async () => {
    const now = new Date(2026, 11, 11, 14, 21);
    await Promise.all([soundDueAlarms(api, now), soundDueAlarms(api, now), soundDueAlarms(api, now)]);
    assert.strictEqual(announced, 1, "announced once");
    console.log("overlapping alarm run test passed");
  })().catch(e => { console.error(e); process.exit(1); });
}

// "Delay next goal" on an alarm popup: it stops the alarm and asks the site to delay the goal.
{
  const { withLine, delayHere } = require("./alarmsound.js");
  const popup = withLine(null, "G starts in 15 minutes", 1000, "2026-12-14 g warn", null, null, "goal@600");
  assert.strictEqual(popup.delay, "goal@600");
  assert.strictEqual(withLine(popup, "Another", 2000).delay, "goal@600"); // kept as lines are added
  assert.strictEqual(withLine(null, "Wake", 1000).delay, undefined);
  const run = async (state, answer) => {
    const store = { account: { base: "https://x", token: "t" }, ...state }, calls = [];
    const api = { storage: { local: { get: async () => store, set: async o => Object.assign(store, o), remove: async keys => [].concat(keys).forEach(k => delete store[k]) } } };
    globalThis.request = async (who, path, options) => { calls.push([path, JSON.parse(options.body)]); return answer; };
    const done = await delayHere(api, new Date(2026, 11, 14, 9, 5));
    return { done, calls, store };
  };
  (async () => {
    const ok = { ok: true, status: 200, json: async () => ({ ok: true }) };
    let r = await run({ alarmPopup: popup }, ok);
    assert.deepStrictEqual([r.done, r.calls, r.store.alarmPopup], [true, [["/api/delay-goal", { date: "2026-12-14", time: "09:05", start: 600 }]], undefined]);
    r = await run({ ringing: { delay: "goal@600", text: "x" } }, ok);
    assert.deepStrictEqual([r.done, r.store.ringing, r.calls.length], [true, undefined, 1]);
    r = await run({ alarmPopup: popup }, { ok: false, status: 409 }); // no goal later today: it still stops
    assert.deepStrictEqual([r.done, r.store.alarmPopup], [false, undefined]);
    r = await run({ alarmPopup: withLine(null, "Wake", 1000, null, null, "wake") }, ok); // not a goal alarm: nothing
    assert.deepStrictEqual([r.done, r.calls.length], [undefined, 0]);
    console.log("delay popup tests passed");
  })().catch(e => { console.error(e); process.exit(1); });
}

// A prelude: the waking up is held while a page of the website plays, and sounds when it is over.
{
  const { soundDueAlarms, preludeOver, preludeAddress } = require("./alarmsound.js");
  assert.strictEqual(preludeAddress("/player?v=a", "https://x.example"), "https://x.example/player?v=a");
  assert.strictEqual(preludeAddress("https://evil.example/", "https://x.example"), null);
  const day = "2026-12-14";
  const wake = { date: day, id: "wake", at: 330, text: "Wake.", sound: "voice", repeat: true, prelude: "/player?v=a" };
  const step = { date: day, id: "stage0", at: 330, text: "Brush.", sound: "voice" };
  const store = { instructions: { alarms: [wake, step] }, account: { token: "t", base: "https://x.example" } };
  const spoken = [], sent = [];
  const api = { storage: { local: { get: async () => ({ ...store }), set: async o => Object.assign(store, o), remove: async keys => [].concat(keys).forEach(k => delete store[k]) } },
    tabs: { query: async () => [{ url: "https://x.example/", id: 1 }], update: async () => {}, create: async () => {} }, windows: { create: async () => {}, update: async () => {} },
    alarms: { create() {}, clear() {} }, action: { setBadgeText() {}, setBadgeBackgroundColor() {} },
    offscreen: { createDocument: async () => {} }, runtime: { sendMessage: async m => { sent.push(m); }, getURL: u => u },
    tts: { getVoices: async () => [], speak: text => spoken.push(text), stop() {} } };
  // After the tests above, which also stand in for "request".
  setTimeout(() => (async () => {
    globalThis.request = async () => ({ ok: true, status: 200, json: async () => ({ ids: {} }) });
    await soundDueAlarms(api, new Date(2026, 11, 14, 5, 30));
    assert.deepStrictEqual([spoken, sent], [[], [{ type: "close-alarm-windows" }, { type: "play-prelude", url: "https://x.example/player?v=a" }]]);
    assert.deepStrictEqual([store.alarmPopup.lines, store.prelude.alarms.map(a => a.id)], [["Wake."], ["wake", "stage0"]]);
    await preludeOver(api);
    assert.deepStrictEqual(spoken, ["Wake. Brush."]);
    assert.deepStrictEqual([store.prelude, store.ringing.id, store.alarmPopup.lines], [undefined, "wake", ["Brush."]]);
    await preludeOver(api); // said again (the browser alarm after the page): nothing more
    assert.strictEqual(spoken.length, 1);
    console.log("prelude tests passed");
  })().catch(e => { console.error(e); process.exit(1); }), 500);
}
