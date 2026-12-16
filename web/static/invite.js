// The "Coordinate meeting" page: who to invite, what for, and the times proposed. The server
// (invites.py) sends the emails and keeps the answers.

{
  const $ = id => document.getElementById(id);
  const element = (tag, props = {}, ...children) => { const n = Object.assign(document.createElement(tag), props); n.append(...children); return n; };
  const button = (textContent, onclick, props = {}) => element("button", { type: "button", textContent, onclick, ...props });
  const WEEKS_AHEAD = 26; // How far ahead the taken times are sent.

  // Every timed event on the calendar takes its time, and nothing else about it is used.
  const taken = new Set();
  function findTaken() {
    taken.clear();
    const tasks = (store.get("tasks") || []).map(t => upgrade(t, () => crypto.randomUUID()));
    const today = keyOf(new Date());
    for (let i = -7; i < WEEKS_AHEAD * 7; i++) {
      const key = addDays(today, i);
      for (const o of dayPlan(tasks, key)) {
        if (!o.time) continue;
        const start = quarterAt(key, minutesOf(o.time)), end = quarterAt(key, minutesOf(o.time) + o.length + 14);
        for (let q = start; q < end; q++) taken.add(q);
      }
    }
  }
  findTaken();

  const painted = new Set();
  const calendar = paintCalendar({ busy: taken, offered: new Set(), painted,
    canPaint: q => !taken.has(q) && q * QUARTER_MS >= Date.now() && q * QUARTER_MS < Date.now() + WEEKS_AHEAD * 7 * 86400000 });
  addEventListener("store", event => {
    if (event.detail !== "tasks") return;
    findTaken();
    for (const q of painted) if (taken.has(q)) painted.delete(q);
    calendar.render();
  });

  // ---- Who to invite ----

  let groups = [[]]; // Each a list of { email, inCharge }.

  function drawGroups() {
    $("groups").replaceChildren(...groups.map((people, g) => {
      const input = element("input", { type: "email", placeholder: "Email address (or several)", ariaLabel: `New person for group ${g + 1}` });
      const add = () => { if (addPeople(g, input.value)) { drawGroups(); $("groups").querySelectorAll(".add-person input")[g].focus(); } };
      input.onkeydown = e => { if (e.key === "Enter") { e.preventDefault(); add(); } };
      input.multiple = true;
      return element("fieldset", { className: "group" },
        element("legend", { textContent: groups.length > 1 ? `Group ${g + 1}` : "Invited" }),
        element("ul", { className: "items" }, ...people.map((p, i) => element("li", {},
          element("span", { textContent: p.email }),
          element("label", { className: "inline" }, element("input", { type: "radio", name: `charge${g}`, checked: p.inCharge,
            onchange: () => people.forEach(o => o.inCharge = o === p) }), "In charge"),
          button("Remove", () => {
            people.splice(i, 1);
            if (p.inCharge && people[0]) people[0].inCharge = true;
            drawGroups();
          }, { ariaLabel: `Remove ${p.email}` })))),
        element("div", { className: "actions add-person" }, input, button("Add", add),
          ...(groups.length > 1 ? [button("Remove group", () => { groups.splice(g, 1); drawGroups(); })] : [])));
    }));
  }

  // Adds the addresses typed; the first of a group is in charge until another is chosen.
  function addPeople(g, typed) {
    const emails = typed.split(/[\s,;]+/).map(e => e.trim().toLowerCase()).filter(Boolean);
    const bad = emails.find(e => !/^[^@<>"]+@[^@<>"]+\.[^@<>"]+$/.test(e));
    if (bad) return problem(`${bad} is not an email address.`);
    for (const email of emails) {
      if (!groups.some(group => group.some(p => p.email === email))) groups[g].push({ email, inCharge: !groups[g].length });
    }
    problem("");
    return emails.length > 0;
  }

  function problem(text) {
    $("problem").textContent = text;
    $("problem").hidden = !text;
    if (text) $("problem").scrollIntoView({ block: "nearest" });
    return false;
  }

  $("add-group").onclick = () => { groups.push([]); drawGroups(); };
  drawGroups();

  // ---- The meeting ----

  const lengthName = m => [m >= 60 && `${Math.floor(m / 60)} hour${m >= 120 ? "s" : ""}`, m % 60 && `${m % 60} minutes`].filter(Boolean).join(" ");
  const setDuration = value => {
    const lengths = [...new Set([15, 30, 45, 60, 90, 120, 180, 240, value])].sort((a, b) => a - b);
    $("duration").replaceChildren(...lengths.map(m => element("option", { value: m, textContent: lengthName(m) })));
    $("duration").value = value;
  };
  setDuration(30);
  $("mode").onchange = () => $("url-line").hidden = $("mode").value !== "video";

  let replaces = null;

  async function post(url, body) {
    const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    if (response?.ok) return response.json();
    const answer = await response?.json().catch(() => null);
    problem(answer?.error || "That didn't work. Check your connection, reload the page and try again.");
    return null;
  }

  $("send").onclick = async () => {
    // An address typed but not yet added counts too.
    const boxes = [...$("groups").querySelectorAll(".add-person input")];
    for (const [g, box] of boxes.entries()) if (box.value.trim() && !addPeople(g, box.value)) return;
    drawGroups();
    const people = groups.filter(g => g.length).flatMap((group, g) => group.map(p => ({ email: p.email, group: g + 1, in_charge: p.inCharge })));
    if (!people.length) return problem("Add the email address of someone to invite.");
    if (!painted.size) return problem("Paint the times you propose on the calendar.");
    problem("");
    $("send").disabled = true;
    const sent = await post("/api/invites", { people, replaces, slots: slotsOf(painted), busy: slotsOf(taken),
      reply_to: $("reply-to").value, message: $("message").value, mode: $("mode").value, url: $("url").value,
      duration: Number($("duration").value), timezone: Intl.DateTimeFormat().resolvedOptions().timeZone });
    $("send").disabled = false;
    if (!sent) return;
    painted.clear();
    groups = [[]];
    replaces = null;
    $("replacing").hidden = true;
    $("message").value = $("url").value = "";
    drawGroups();
    calendar.render();
    await list();
    $("sent").scrollIntoView({ block: "nearest" });
  };

  if ($("send-verify")) $("send-verify").onclick = async () => {
    if (await post("/api/verify-email", {})) $("send-verify").replaceWith("Sent. Open the link in the email, then reload this page.");
  };

  // ---- Sent invitations ----

  // Fills the form with an earlier invitation and the times a group proposed instead.
  function reuse(meeting, slots) {
    groups = [...new Set(meeting.people.map(p => p.group))].map(g => meeting.people.filter(p => p.group === g).map(p => ({ email: p.email, inCharge: p.in_charge })));
    for (const key of ["message", "mode", "url"]) $(key).value = meeting[key];
    $("reply-to").value = meeting.reply_to;
    setDuration(meeting.duration);
    $("mode").onchange();
    painted.clear();
    for (const q of quartersOf(slots)) if (!taken.has(q)) painted.add(q);
    replaces = meeting.id;
    $("replacing").hidden = false;
    drawGroups();
    const first = Math.min(...painted);
    if (painted.size) calendar.show(keyOf(new Date(first * QUARTER_MS)));
    $("groups").scrollIntoView();
  }

  // ---- Share links ----

  const shown = new Set(); // Invitations whose links are unfolded, kept over redraws.

  // A button that copies, and says so. Where copying is refused, the text is shown selected instead.
  function copyButton(label, text, box) {
    return button(label, async event => {
      const pressed = event.currentTarget;
      try {
        await navigator.clipboard.writeText(text);
        pressed.textContent = "Copied";
        setTimeout(() => pressed.textContent = label, 2000);
      } catch {
        box.value = text;
        box.select();
      }
    });
  }

  // Each person's own link, the same as in their email: whoever opens it answers as them.
  function shareLinks(m) {
    const how = { video: "video call", "in-person": "in person", phone: "phone call" }[m.mode];
    const rows = m.people.map(p => {
      const box = element("input", { type: "url", readOnly: true, value: p.link, ariaLabel: `Link for ${p.email}`, onfocus: e => e.target.select() });
      const text = m.status === "confirmed"
        ? `Our meeting (${how}) is confirmed for ${slotText([m.start, m.start + m.duration])}. Details: ${p.link}`
        : `Are you free to meet (${how}, ${lengthName(m.duration)})? Pick a time here: ${p.link}`;
      return element("li", { className: "share" }, element("strong", { textContent: `Link for ${p.email}` }), box,
        element("div", { className: "actions" }, copyButton("Copy link", p.link, box), copyButton("Copy text to share", text, box)));
    });
    const details = element("details", { open: shown.has(m.id) }, element("summary", { textContent: "Share links" }),
      element("p", { className: "muted", textContent: "Send each link only to its own person, in a private message: whoever opens it can answer as them." }),
      element("ul", { className: "items" }, ...rows));
    details.ontoggle = () => shown[details.open ? "add" : "delete"](m.id);
    return details;
  }

  async function list() {
    const response = await fetch("/api/invites").catch(() => null);
    if (!response?.ok) return;
    const { meetings } = await response.json();
    $("none").hidden = meetings.length > 0;
    $("sent").replaceChildren(...meetings.map(m => {
      const item = element("li", { className: "item" });
      const status = { open: m.clash ? "No time suits everyone" : "Waiting for answers", confirmed: m.start && `Confirmed: ${slotText([m.start, m.start + m.duration])}`,
        cancelled: "Cancelled", replaced: "Replaced by a newer invitation" }[m.status];
      item.append(element("strong", { textContent: status }), element("p", { className: "muted", textContent:
        `To ${m.people.map(p => p.email + (p.stopped ? " (unsubscribed)" : "")).join(", ")}. First proposed: ${slotText(m.proposed[0])}.` }));
      for (const g of m.groups) {
        const said = { yes: "picked", no: "declined", counter: "proposed instead" }[g.answer];
        item.append(element("p", { textContent: `${m.groups.length > 1 ? `Group ${g.group}: ` : ""}${said ? `${g.by} ${said}${g.slots.length ? `: ${g.slots.map(slotText).join("; ")}` : ""}` : "no answer yet"}` }));
        if (g.answer !== "counter" || m.status !== "open") continue;
        const actions = element("div", { className: "actions" });
        const start = g.free.find(([a, b]) => b - a >= m.duration && a * 60000 > Date.now())?.[0];
        if (m.groups.length === 1 && start) actions.append(button(`Accept ${slotText([start, start + m.duration])}`, async () => {
          if (await post(`/api/invites/${m.id}/accept`, { start })) { list(); store.refresh(true); }
        }, { className: "primary" }));
        actions.append(button("Send these times to everyone", () => reuse(m, g.slots)));
        item.append(actions);
      }
      if (m.status === "open" || m.status === "confirmed") item.append(shareLinks(m), button("Cancel meeting", async () => {
        if (confirm("Cancel this meeting and email everyone invited?") && await post(`/api/invites/${m.id}/cancel`, {})) { list(); store.refresh(true); }
      }));
      return item;
    }));
  }
  list();
  addEventListener("focus", list);
}
