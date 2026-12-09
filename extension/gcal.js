// On Google Calendar pages, notes the events on screen so that the Plan page can
// copy them. Only what the page already shows is read. Runs beside the page's own
// scripts, so its names are kept to itself.
(() => {
  const api = globalThis.browser || globalThis.chrome;

  // The year the page is showing, from its address (".../r/week/2026/12/9"), else this year.
  const pageYear = () => location.pathname.match(/\/(\d{4})\/\d{1,2}(?:\/\d{1,2})?(?:\/|$)/)?.[1] || String(new Date().getFullYear());

  // The account's address prefix, so that an event's own page is opened under it.
  const prefix = location.pathname.match(/^\/calendar\/u\/\d+/)?.[0] || "/calendar";
  // On an event's own page: the event's ID.
  const opened = decodeURIComponent(location.pathname.match(/\/eventedit\/([^/?]+)/)?.[1] || "");
  let announced = false;
  const announce = () => {
    if (announced) return;
    announced = true;
    api.runtime.sendMessage({ type: "gcal-read" }).catch(() => {});
  };

  // The events now on the page, by key.
  function scan() {
    const found = {};
    for (const chip of document.querySelectorAll("[data-eventchip]")) {
      const event = parseChip(chip.getAttribute("aria-label") || chip.textContent, pageYear());
      if (!event) continue;
      const eid = chip.getAttribute("data-eventid") || "";
      found[`${eid || `${event.title}|${event.time}`}@${event.date}`] = { ...event, eid, u: prefix };
    }
    return found;
  }

  // An event's own page: files what it says under the events with that ID.
  let lastDetails = "";
  async function readEventPage() {
    // The page is drawn once its title box has the event's title. An event one may not
    // edit has no box: its page is drawn once it shows the title as text.
    const { gcal: known } = await api.storage.local.get({ gcal: {} });
    const text = document.body?.innerText || "";
    const titles = Object.values(known).filter(e => decodeURIComponent(e.eid || "") === opened).map(e => e.title);
    if (!document.querySelector('input[aria-label*="title" i]')?.value && !titles.some(t => t && text.includes(t))) return;
    const details = readDetails(document);
    const same = JSON.stringify(details) === lastDetails;
    lastDetails = JSON.stringify(details);
    if (!same) return; // wait for a second look with the same result
    const { gcal } = await api.storage.local.get({ gcal: {} });
    const now = Date.now();
    const next = { ...gcal };
    for (const [key, e] of Object.entries(gcal)) {
      if (decodeURIComponent(e.eid || "") === opened) {
        next[key] = { ...e, details: hasDetails(details) ? details : null, detailsFor: eventSignature(e), detailsAt: now, detailsVer: READER, seen: now };
      }
    }
    await api.storage.local.set({ gcal: next });
    announce();
  }

  let shown = 0;
  let lastLook = "";

  async function check() {
    // Reloading or removing the extension orphans this copy of the script: stop it.
    if (!api.runtime?.id) return clearInterval(timer);
    // Only if the account page has switched it on.
    if (!(await api.storage.local.get({ gcalSync: true })).gcalSync) return;
    if (opened) return readEventPage();
    // Background tabs are read too: the extension opens them to see further ahead.
    const found = scan();
    const count = Object.keys(found).length;
    const looked = Object.keys(found).sort().join("|");
    const settled = looked === lastLook && document.readyState === "complete";
    lastLook = looked;
    // The same events twice running means the page has finished drawing.
    if (count && count === shown) announce();
    shown = count;
    if (!count) return;
    const { gcal } = await api.storage.local.get({ gcal: {} });
    const now = Date.now();
    const next = { ...gcal };
    let changed = false;
    for (const [key, event] of Object.entries(found)) {
      const old = gcal[key];
      // Anything new or altered is stamped, so that the newest copy wins when browsers sync.
      // What was read from the event's own page stays, until the event changes.
      // One that was marked deleted and is back is no longer.
      if (!old || old.gone || ["title", "date", "time", "length", "eid", "u"].some(field => old[field] !== event[field])) {
        next[key] = { ...old, ...event, seen: now };
        delete next[key].gone;
        changed = true;
      }
    }
    // Events stored for the days this page shows that it no longer has were deleted in Google
    // Calendar. They are marked, not dropped, so that the mark reaches the account too.
    const range = settled && visibleDays(location.pathname, document.title, pageYear());
    if (range) {
      const overflow = [...document.querySelectorAll("button, [role=button], span")].some(el => !el.children.length && /^\+\s?\d+\s+more$/i.test(el.textContent.trim()));
      for (const key of missingEvents(gcal, found, range, prefix, overflow)) {
        next[key] = { ...gcal[key], gone: now, seen: now };
        changed = true;
      }
    }
    if (changed) await api.storage.local.set({ gcal: pruneGcal(next, now) });
  }

  if (typeof module !== "undefined") return;
  const timer = setInterval(check, 2000);
  // Tells the extension a calendar is open, so that it can look further ahead.
  api.runtime.sendMessage({ type: "gcal-open" }).catch(() => {});
  check();
})();
