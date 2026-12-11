// The signed-in user's data, which the server keeps in PostgreSQL. The page
// arrives with a copy; changes are sent back one at a time for each kind. A
// "store" event says that a kind was changed from elsewhere.
const store = (() => {
  const { user, docs } = JSON.parse(document.getElementById("store").textContent);
  const queued = {}; // The save in progress for each kind.
  const waiting = {}; // How many saves of each kind are not finished.
  const risky = {}; // How many of those are too large to finish once the page is left.

  const copy = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value));
  const changed = key => dispatchEvent(new CustomEvent("store", { detail: key }));

  function warn(text) {
    let node = document.getElementById("store-warning");
    if (!node) {
      node = Object.assign(document.createElement("p"), { id: "store-warning", className: "late", role: "alert" });
      document.querySelector("main").prepend(node);
    }
    node.textContent = text;
  }

  async function send(key) {
    const { value, version = 0 } = docs[key];
    const body = JSON.stringify({ value, version });
    const response = await fetch(`/api/data/${key}`, { method: "PUT", body,
      // Lets a small save finish even if the page is left straight away.
      keepalive: body.length < 60000,
      headers: { "Content-Type": "application/json" } });
    if (response.status === 409) {
      docs[key] = await response.json();
      warn("This was changed somewhere else, so your last change wasn't saved. The latest is shown now.");
      changed(key);
    } else if (response.status === 401) {
      warn("You are signed out, so changes aren't being saved. Reload the page to sign in.");
    } else if (!response.ok) {
      throw new Error(`Save failed: ${response.status}`);
    } else {
      docs[key].version = (await response.json()).version;
      document.getElementById("store-warning")?.remove();
    }
  }

  function set(key, value) {
    // Saving what is already saved only makes the page slow, and warn about leaving it.
    if (docs[key]?.version && JSON.stringify(docs[key].value) === JSON.stringify(value)) return queued[key] || Promise.resolve();
    docs[key] = { version: 0, ...docs[key], value: copy(value) };
    waiting[key] = (waiting[key] || 0) + 1;
    // A small save finishes even if the page is left (see send), so only a large one is worth a warning.
    const large = JSON.stringify(value).length >= 50000;
    if (large) risky[key] = (risky[key] || 0) + 1;
    queued[key] = (queued[key] || Promise.resolve())
      .then(() => send(key))
      .catch(error => {
        console.error(error);
        warn("Couldn't save. Check your connection, then make the change again.");
      })
      .finally(() => { waiting[key]--; if (large) risky[key]--; });
    return queued[key];
  }

  const get = key => copy(docs[key]?.value);

  // Picks up changes made on other devices and tabs.
  async function refresh() {
    if (document.visibilityState !== "visible" && !arguments[0]) return;
    const response = await fetch("/api/data").catch(() => null);
    if (!response?.ok) return;
    for (const [key, doc] of Object.entries(await response.json())) {
      if (waiting[key] || docs[key]?.version === doc.version) continue;
      docs[key] = doc;
      changed(key);
    }
  }
  document.addEventListener("visibilitychange", refresh);
  addEventListener("focus", refresh);

  addEventListener("beforeunload", event => {
    if (Object.values(risky).some(Boolean)) event.preventDefault();
  });

  // Moves what this browser saved before there were accounts. It is removed
  // from the browser only once the server has it.
  async function move(old, key, convert = value => value) {
    const saved = localStorage.getItem(old);
    if (saved === null || docs[key]) return;
    let value;
    try { value = convert(JSON.parse(saved)); } catch { return; }
    await set(key, value);
    if (docs[key].version) localStorage.removeItem(old);
  }
  move("minclutter-plan", "tasks");
  move("minclutter-goals", "goals");

  // Signs the extension in to this account, when its bridge asks.
  addEventListener("message", async event => {
    if (event.source !== window || event.data?.from !== "minclutter-link") return;
    const response = await fetch("/api/token", { method: "POST", body: "{}", headers: { "Content-Type": "application/json" } });
    if (!response.ok) return;
    const { token } = await response.json();
    window.postMessage({ from: "minclutter-page", type: "link", token, user }, location.origin);
  });

  return { get, set, refresh };
})();
