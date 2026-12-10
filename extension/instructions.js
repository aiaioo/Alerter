// Gets the day's alarms from the website, for the extension to sound itself. The website
// works out the alarms (GET /api/alarms) from the routine, the goals and the calendar, so the
// extension knows nothing of them, or of any Shepherd, and only plays what it is given;
// playback-core.js, which it shares with the website, has how. Nothing is saved to a file:
// downloads that start on their own look alarming, and alerter.py no longer sounds alarms.

// What the website says to play, for today (by the user's own clock) and tomorrow:
// { version, through, alarms, locks, voice }, or null if no alarms are set up. Throws if the
// website can't be asked. "ask" is how, for the tests.
async function fetchInstructions(account, now = new Date(), ask = request) {
  const response = await ask(account, `/api/alarms?date=${localDateKey(now)}`);
  if (!response.ok) throw Object.assign(new Error(`Couldn't get the alarms: ${response.status}`), { status: response.status });
  return (await response.json()).instructions;
}

// Keeps the latest alarms in the extension's storage, where alarmsound.js reads them.
async function writeInstructions(api, account) {
  await api.storage.local.set({ instructions: await fetchInstructions(account), alarmsStatus: "ok" });
}

// Alarms sound only while the account is signed in: when it isn't, the alarms are forgotten, the icon
// and the popup say so, and the website's own page sounds them while it is open (see bridge.js).
const signedOutOf = api => api.storage.local.set({ alarmsStatus: "signedout" }).then(() => api.storage.local.remove("instructions"));

if (typeof module !== "undefined") module.exports = { fetchInstructions };
