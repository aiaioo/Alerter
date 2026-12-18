// Keeps the time spent on the web resources of goals. The browser extension has the log of which address was in
// front and for how long, for the last 35 days, on this device only; this asks it (as the Plan page does) for what
// is new since last time and adds it up in the account ("content-time": { ms: { address: milliseconds }, since: { device: time } }),
// so the totals outlast the log and add up across devices.
(() => {
  const KEY = "content-time", FIRST = 35 * 86400000, EVERY = 60 * 60000, DAY = 86400000, STAMP = "content-time-saved";
  const device = localStorage.getItem("content-time-device") || (() => {
    const id = crypto.randomUUID();
    localStorage.setItem("content-time-device", id);
    return id;
  })();
  const doc = () => store.get(KEY) || { ms: {}, since: {} };
  const resources = () => [...new Set((store.get("goals") || []).flatMap(goal => goal.videos || []))];
  let asked = null, answered = false;
  // Time in terminals (terminal/install.sh), kept by the site as spans like the extension's. It is
  // added when shown, not to "content-time", so that a resource added later counts its earlier time.
  let terminal = [];
  window.terminalSpans = fetch("/api/terminal", { credentials: "same-origin" })
    .then(reply => reply.ok ? reply.json() : { spans: [] }).then(reply => terminal = reply.spans).catch(() => terminal);
  window.terminalSpans.then(spans => {
    if (!spans.length) return;
    dispatchEvent(new CustomEvent("store", { detail: KEY }));
    // The same by day and goal, for the Goal Shepherd. The terminal spans are all of them, so this replaces the last.
    const saved = store.get("content-days");
    const terminal = lastDays(goalDays((store.get("goals") || []).filter(g => !g.met), spans));
    if (JSON.stringify(terminal) !== JSON.stringify(saved?.terminal || {})) store.set("content-days", { ...saved, days: saved?.days || {}, terminal });
  });
  // All the time on each resource, { address: ms }.
  window.timeSpent = () => addTime(doc().ms, resources(), terminal);

  function ask() {
    // Once a day is enough: the extension keeps the log for 35 days, so nothing is lost by waiting.
    if (asked || Date.now() - Number(localStorage.getItem(STAMP) || 0) < DAY) return;
    const last = doc().since[device];
    const start = last ?? Date.now() - FIRST;
    asked = { start, end: Date.now(), last };
    window.postMessage({ from: "minclutter-page", type: "tabs", start: asked.start, end: asked.end }, location.origin);
    // Unanswered: there is no extension here, or it isn't signed in yet. It tries again when it next speaks, or in a few minutes.
  }

  addEventListener("message", event => {
    const msg = event.data;
    if (event.source !== window || event.origin !== location.origin || msg?.from !== "minclutter-extension") return;
    const reply = msg.tabSpans;
    if (!reply) { if (!answered) { asked = null; ask(); } return; }
    // Another page of the plan asked for something else (the Plan page), or this was already added.
    if (!asked || reply.start !== asked.start || reply.end !== asked.end) return;
    const { start, end, last } = asked;
    asked = null;
    answered = true;
    if (!reply.tracking) return;
    localStorage.setItem(STAMP, String(Date.now()));
    const now = doc();
    // Another tab of this page may have added these already.
    if (now.since[device] !== last) return;
    const ms = addTime(now.ms, resources(), reply.spans);
    // The same time by day and goal, which the Goal Shepherd counts as progress.
    const added = goalDays((store.get("goals") || []).filter(g => !g.met), reply.spans);
    if (Object.keys(added).length) store.set("content-days", mergeGoalDays(store.get("content-days"), added));
    // Nothing new to add: not worth a save on every page.
    if (JSON.stringify(ms) === JSON.stringify(now.ms)) return;
    store.set(KEY, { ms, since: { ...now.since, [device]: end } });
  });

  ask();
  setInterval(() => { asked = null; ask(); }, EVERY);
})();
