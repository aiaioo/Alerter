// The signed-in user's data, which the server keeps in PostgreSQL. The page
// arrives with a copy; changes are sent back one at a time for each kind. A
// "store" event says that a kind was changed from elsewhere.
const store = (() => {
  const { user, docs } = JSON.parse(document.getElementById("store").textContent);
  const queued = {}; // The save in progress for each kind.
  const waiting = {}; // How many saves of each kind are not finished.
  const sending = {}; // The value of each kind on its way to the server.
  // What the server didn't have when a page was left, kept in the browser for the next page to send.
  const UNSENT = `minclutter-unsent-${user}`;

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
    sending[key] = value;
    const response = await fetch(`/api/data/${key}`, { method: "PUT", body,
      // Lets a small save finish even if the page is left straight away.
      keepalive: body.length < 60000,
      headers: { "Content-Type": "application/json" } });
    if (response.status === 409) {
      const latest = await response.json();
      // Not a clash if what is there is what was being saved.
      if (same(latest.value, value)) docs[key].version = latest.version;
      else {
        docs[key] = latest;
        warn("This was changed somewhere else, so your last change wasn't saved. The latest is shown now.");
        changed(key);
      }
    } else if (response.status === 401) {
      warn("You are signed out, so changes aren't being saved. Reload the page to sign in.");
    } else if (!response.ok) {
      throw new Error(`Save failed: ${response.status}`);
    } else {
      docs[key].version = (await response.json()).version;
      document.getElementById("store-warning")?.remove();
    }
    // The server has answered for the latest of this kind, so nothing needs keeping.
    if (response.status !== 401 && waiting[key] === 1) forget(key);
  }

  function set(key, value) {
    // Saving what is already saved only makes the page slow.
    if (docs[key]?.version && JSON.stringify(docs[key].value) === JSON.stringify(value)) return queued[key] || Promise.resolve();
    return save(key, value);
  }

  function save(key, value) {
    docs[key] = { version: 0, ...docs[key], value: copy(value) };
    waiting[key] = (waiting[key] || 0) + 1;
    queued[key] = (queued[key] || Promise.resolve())
      .then(() => send(key))
      .catch(error => {
        console.error(error);
        warn("Couldn't save. Check your connection, then make the change again.");
      })
      .finally(() => waiting[key]--);
    return queued[key];
  }

  // Whether two values are alike, in whatever order their names are (the database changes it).
  function same(a, b) {
    const ordered = value => JSON.stringify(value, (_, v) => v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([x], [y]) => x < y ? -1 : 1)) : v);
    return ordered(a) === ordered(b);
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

  // Leaving the page doesn't ask anything. A small save finishes anyway (see send), but a large one
  // may be cut off, so whatever is not finished is written down here and sent by the next page.
  const unsent = () => { try { return JSON.parse(localStorage.getItem(UNSENT)) || {}; } catch { return {}; } };

  function keep() {
    const keys = Object.keys(waiting).filter(key => waiting[key]);
    if (!keys.length) return true;
    const kept = unsent();
    for (const key of keys) kept[key] = { value: docs[key].value, version: docs[key].version, sent: sending[key] };
    try { localStorage.setItem(UNSENT, JSON.stringify(kept)); } catch { return false; }
    return true;
  }
  // The browser asks only if there is no room to write it down.
  addEventListener("beforeunload", event => { if (!keep()) event.preventDefault(); });
  addEventListener("pagehide", keep);

  function forget(key) {
    const kept = unsent();
    if (!(key in kept)) return;
    delete kept[key];
    try {
      if (Object.keys(kept).length) localStorage.setItem(UNSENT, JSON.stringify(kept));
      else localStorage.removeItem(UNSENT);
    } catch {}
  }

  // Sends what an earlier page didn't finish, unless it has since been changed elsewhere. It stays
  // written down until the server has it, in case this page doesn't manage either.
  for (const [key, { value, version, sent }] of Object.entries(unsent())) {
    const now = docs[key];
    if ((now?.version || 0) === version || (sent !== undefined && same(now?.value, sent))) save(key, value);
    else forget(key);
  }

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
