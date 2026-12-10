// Writes the day's alarms to a file, Downloads/Alerter/instructions.json, for
// alerter.py to read and sound: the browser can only save into its Downloads
// folder. plan-core.js and routine-core.js are copies of the website's (web/static);
// test.js checks that they match. The file covers today and tomorrow, and is
// rewritten only when it would change.

const INSTRUCTIONS_FILE = "Alerter/instructions.json";

// What the file says, for the days from today, or null if no alarms are set up.
function alarmInstructions(docs, now = new Date()) {
  const routine = routineOf(docs.routine?.value);
  if (!routine.enabled) return null;
  const goals = docs.goals?.value || [];
  const tasks = (docs.tasks?.value || []).map(t => upgrade(t, () => crypto.randomUUID()));
  const today = keyOf(now), tomorrow = addDays(today, 1);
  const alarms = [today, tomorrow].flatMap(date => alarmsFor(date, routine, goals, tasks).map(a => ({ date, ...a })));
  // When only the site is allowed, on each of those days that has such a stretch.
  const locks = [today, tomorrow].flatMap(date => {
    const window = lockWindow(routine, weekdayOf(date));
    return window ? [{ date, from: window.from, until: window.until }] : [];
  });
  return { version: 1, through: tomorrow, alarms, locks, voice: routine.voice || "" };
}

// Saves the file, unless it is already as it should be. A download that
// finishes is dropped from the browser's list, leaving the file where it is.
async function writeInstructions(api, docs) {
  const instructions = alarmInstructions(docs);
  const { alarmsInBrowser = true } = await api.storage.local.get({ alarmsInBrowser: true });
  // The browser sounds them itself, so alerter.py is told to leave them alone.
  const text = JSON.stringify({ instructions, alarmsInBrowser });
  await api.storage.local.set({ instructions });
  const { instructionsText = null } = await api.storage.local.get({ instructionsText: null });
  if (text === instructionsText) return;
  const body = JSON.stringify({ ...(instructions || { version: 1, through: keyOf(new Date()), alarms: [] }), browserSounds: alarmsInBrowser, written: new Date().toISOString() });
  const id = await api.downloads.download({ url: `data:application/json;charset=utf-8,${encodeURIComponent(body)}`,
    filename: INSTRUCTIONS_FILE, conflictAction: "overwrite", saveAs: false });
  const forget = delta => {
    if (delta.id !== id || !delta.state) return;
    if (delta.state.current === "complete") api.downloads.erase({ id });
    if (delta.state.current !== "in_progress") api.downloads.onChanged.removeListener(forget);
  };
  api.downloads.onChanged.addListener(forget);
  await api.storage.local.set({ instructionsText: text });
}

if (typeof module !== "undefined") module.exports = { alarmInstructions };
