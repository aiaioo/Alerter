// Gets the day's alarms from the website and writes them to a file, Downloads/Alerter/
// instructions.json, for alerter.py to read and sound: the browser can only save into its
// Downloads folder. The website works out the alarms (GET /api/alarms) from the routine, the
// goals and the calendar, so the extension knows nothing of them, or of any Shepherd, and only
// plays what it is given; playback-core.js, which it shares with the website, has how. The
// file covers today and tomorrow, and is rewritten only when it would change.

const INSTRUCTIONS_FILE = "Alerter/instructions.json";

// What the website says to play, for today (by the user's own clock) and tomorrow:
// { version, through, alarms, locks, voice }, or null if no alarms are set up. Throws if the
// website can't be asked. "ask" is how, for the tests.
async function fetchInstructions(account, now = new Date(), ask = request) {
  const response = await ask(account, `/api/alarms?date=${localDateKey(now)}`);
  if (!response.ok) throw new Error(`Couldn't get the alarms: ${response.status}`);
  return (await response.json()).instructions;
}

// Saves the file, unless it is already as it should be. A download that
// finishes is dropped from the browser's list, leaving the file where it is.
async function writeInstructions(api, account) {
  const instructions = await fetchInstructions(account);
  const { alarmsInBrowser = true } = await api.storage.local.get({ alarmsInBrowser: true });
  // The browser sounds them itself, so alerter.py is told to leave them alone.
  const text = JSON.stringify({ instructions, alarmsInBrowser });
  await api.storage.local.set({ instructions });
  const { instructionsText = null } = await api.storage.local.get({ instructionsText: null });
  if (text === instructionsText) return;
  const body = JSON.stringify({ ...(instructions || { version: 1, through: localDateKey(new Date()), alarms: [] }), browserSounds: alarmsInBrowser, written: new Date().toISOString() });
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

if (typeof module !== "undefined") module.exports = { fetchInstructions };
