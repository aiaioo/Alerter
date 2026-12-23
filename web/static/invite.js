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
  const dotted = []; // The times of proposals still out, a layer to each.
  let proposals = []; // The sent invitations, as the server last gave them.
  const calendar = paintCalendar({ busy: taken, offered: new Set(), painted, dotted, onChange: () => check(),
    canPaint: q => !taken.has(q) && q * QUARTER_MS >= Date.now() && q * QUARTER_MS < Date.now() + WEEKS_AHEAD * 7 * 86400000 });
  addEventListener("store", event => {
    if (event.detail !== "tasks") return;
    findTaken();
    for (const q of painted) if (taken.has(q)) painted.delete(q);
    calendar.render();
    check();
  });

  // ---- Who to invite ----

  let groups = [[]]; // Each a list of { email, inCharge }.

  function drawGroups() {
    queueMicrotask(check); // Once the rest of this script, which check needs, has run.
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
    $("problem").style.animation = "none";
    void $("problem").offsetWidth; // So that the flash starts over.
    $("problem").style.animation = "";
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
  // A title left as it comes, or empty, is sent as none, and the server writes the usual one.
  const ownTitle = () => $("subject").value === $("subject").defaultValue ? "" : $("subject").value.trim();
  $("subject").onblur = () => { if (!$("subject").value.trim()) $("subject").value = $("subject").defaultValue; };
  $("mode").onchange = () => $("url-line").hidden = $("mode").value !== "video";
  $("mode").onchange(); // The browser may have kept an earlier choice.

  let replaces = null;
  let editing = null; // The sent invitation being changed.

  const remindAt = () => { const [h, m] = ($("remind-at").value || "06:00").split(":").map(Number); return h * 60 + m; };
  const clock = minutes => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

  async function post(url, body) {
    const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    if (response?.ok) return response.json();
    const answer = await response?.json().catch(() => null);
    problem(answer?.error || "That didn't work. Check your connection, reload the page and try again.");
    // People who stopped these emails may be asked, once, to allow them again.
    $("problem").append(...(answer?.ask || []).map(askButton));
    return null;
  }

  function askButton(email) {
    return button(`Send one last request to ${email}`, async event => {
      const pressed = event.currentTarget;
      if (!confirm(`Ask ${email} to allow your invitations again? This can be done only once.`)) return;
      if (await post("/api/invites/ask", { email })) { pressed.replaceWith(` ✓ Request sent to ${email}.`); list(); }
    });
  }

  // A green border that fades, to show that a click worked.
  function flash(node) {
    node.classList.add("sent-flash");
    node.addEventListener("animationend", () => node.classList.remove("sent-flash"), { once: true });
  }

  // ---- What is still needed ----

  const isEmail = e => /^[^@<>"]+@[^@<>"]+\.[^@<>"]+$/.test(e);
  let sending = false;

  // The button works only once an invitation can go out; till then, what is missing is listed.
  function check() {
    const typed = [...$("groups").querySelectorAll(".add-person input")].flatMap(box => box.value.split(/[\s,;]+/).filter(Boolean));
    const duration = Number($("duration").value);
    const long = slotsOf(painted).some(([a, b]) => b - Math.max(a, Math.ceil(Date.now() / 900000) * 15) >= duration);
    const url = $("url").value.trim();
    const missing = [
      $("send-verify") || $("verify") ? "confirm your email address (at the top of this page)" : "",
      !editing && !typed.length && !groups.some(g => g.length) ? "add someone to invite" : "",
      !editing && typed.some(e => !isEmail(e)) ? "finish or clear the email address being typed" : "",
      !long ? `paint at least ${lengthName(duration)} in one stretch on the calendar` : "",
      $("mode").value === "video" && url && (!url.startsWith("https://") || /\s/.test(url)) ? "make the video link start with https://, or leave it empty" : "",
    ].filter(Boolean);
    $("send").disabled = $("send-top").disabled = sending || missing.length > 0;
    $("missing").textContent = missing.length ? `To ${editing ? "save" : "send"}: ${missing.join("; ")}.` : "";
    $("missing-top").textContent = editing ? $("missing").textContent : "";
  }
  // Typing and choosing, anywhere on the page.
  for (const type of ["input", "change"]) document.addEventListener(type, check);
  // The address may have been confirmed in another tab.
  addEventListener("focus", async () => {
    if (!$("verify")) return;
    const response = await fetch("/api/verify-email").catch(() => null);
    if (response?.ok && (await response.json()).verified) {
      $("verify").remove();
      $("form").inert = false;
      $("form").classList.remove("locked");
      problem("");
      check();
    }
  });

  // What the form says about the meeting, apart from who is invited.
  const details = () => ({ slots: slotsOf(painted), busy: slotsOf(taken), message: $("message").value, subject: ownTitle(), mode: $("mode").value,
    url: $("url").value, duration: Number($("duration").value), remind_at: remindAt(), remind_most: Number($("remind-most").value),
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone });

  // The form as it comes, but for the people typed in.
  function clearForm() {
    painted.clear();
    replaces = editing = null;
    showMode();
    setDuration(30);
    $("mode").selectedIndex = 0;
    $("url").value = "";
    $("remind-at").value = "06:00";
    $("remind-most").value = "2";
    $("message").value = $("message").defaultValue;
    $("subject").value = $("subject").defaultValue;
    $("mode").onchange();
    calendar.forget();
  }

  // Shades the times of the proposals still awaiting a time: open ones that somebody hasn't
  // declined. Not the one being edited or replaced, whose times are what is being painted.
  function shadeProposed() {
    const now = Date.now() / QUARTER_MS;
    dotted.splice(0, Infinity, ...proposals
      .filter(m => m.status === "open" && !m.expired && m.id !== editing?.id && m.id !== replaces && !m.groups.every(g => g.answer === "no"))
      .map(m => ({ seed: m.id, set: new Set([...quartersOf(m.standing)].filter(q => q >= now)) })));
    calendar.render();
  }

  function showMode() {
    shadeProposed();
    $("editing").hidden = !editing;
    $("whom").hidden = Boolean(editing);
    $("replacing").hidden = !replaces;
    $("send").textContent = editing ? "Save changes" : "Send invitations";
    $("send-top").textContent = "Save changes";
    $("save-here").hidden = !editing;
    check();
  }

  $("stop-editing").onclick = () => { problem(""); clearForm(); };

  $("send").onclick = $("send-top").onclick = async () => {
    const edited = editing;
    let people = [];
    if (!edited) {
      // An address typed but not yet added counts too.
      const boxes = [...$("groups").querySelectorAll(".add-person input")];
      for (const [g, box] of boxes.entries()) if (box.value.trim() && !addPeople(g, box.value)) return;
      drawGroups();
      people = groups.filter(g => g.length).flatMap((group, g) => group.map(p => ({ email: p.email, group: g + 1, in_charge: p.inCharge })));
      if (!people.length) return problem("Add the email address of someone to invite.");
    }
    if (!painted.size) return problem("Paint the times you propose on the calendar.");
    problem("");
    sending = true;
    check();
    $("done").textContent = "";
    $("send").textContent = edited ? "Saving…" : "Sending…";
    if (edited) $("send-top").textContent = "Saving…";
    const sent = await post(edited ? `/api/invites/${edited.id}/edit` : "/api/invites",
      edited ? details() : { people, replaces, ...details() });
    sending = false;
    showMode();
    if (!sent) return list();
    if (!edited) groups = [[]];
    clearForm();
    drawGroups();
    await list();
    // Says it worked, where the page is taken to.
    $("done").textContent = edited ? "✓ Changes saved. Nobody was emailed."
      : `✓ Invitations sent to ${people.length === 1 ? "1 person" : `${people.length} people`}.`;
    $("done").scrollIntoView();
    const changed = edited ? $("sent").querySelector(`[data-id="${edited.id}"]`) : $("sent").firstElementChild; // Newest first.
    if (changed) flash(changed);
  };

  if ($("send-verify")) $("send-verify").onclick = async () => {
    if (await post("/api/verify-email", {})) {
      $("send-verify").replaceWith("✓ Sent. Open the link in the email, then come back here.");
      flash($("verify"));
    }
  };

  // ---- Sent invitations ----

  // Puts an invitation's details, and those times, in the form.
  function fill(meeting, slots, duration, keepPast = false) {
    for (const key of ["message", "mode", "url"]) $(key).value = meeting[key];
    setDuration(duration);
    $("remind-at").value = clock(meeting.remind_at);
    $("remind-most").value = meeting.remind_most;
    $("subject").value = meeting.subject || $("subject").defaultValue;
    $("mode").onchange();
    painted.clear();
    for (const q of quartersOf(slots)) if (!taken.has(q) && (keepPast || q * QUARTER_MS >= Date.now())) painted.add(q);
    calendar.forget();
    problem("");
    showMode();
    const ahead = [...painted].filter(q => q * QUARTER_MS >= Date.now()), shownFirst = ahead.length ? ahead : [...painted];
    if (shownFirst.length) calendar.show(dayKey(Math.min(...shownFirst) * QUARTER_MS));
  }

  // Fills the form with an earlier invitation and the times a group proposed instead.
  function reuse(meeting, slots, duration) {
    groups = [...new Set(meeting.people.map(p => p.group))].map(g => meeting.people.filter(p => p.group === g).map(p => ({ email: p.email, inCharge: p.in_charge })));
    replaces = meeting.id;
    editing = null;
    fill(meeting, slots, duration);
    drawGroups();
    $("whom").scrollIntoView();
  }

  function edit(meeting) {
    editing = meeting;
    replaces = null;
    $("editing-who").textContent = `Invited: ${meeting.people.map(p => p.email).join(", ")}`;
    fill(meeting, meeting.proposed, meeting.duration, true);
    $("editing").scrollIntoView();
  }

  // ---- Share links ----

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

  // A person's own link, the same as in their email: whoever opens it answers as them. None for a
  // finished invitation, or for someone who has stopped these emails.
  function shareLink(m, p) {
    if (m.finished || p.stopped) return [];
    const how = { video: "video call", "in-person": "in person", phone: "phone call" }[m.mode];
    const box = element("input", { type: "url", readOnly: true, value: p.link, ariaLabel: `Link for ${p.email}`, onfocus: e => e.target.select() });
    const text = m.status === "confirmed"
      ? `Our meeting (${how}) is confirmed for ${slotText([m.start, m.start + m.duration])}. Details: ${p.link}`
      : `Are you free to meet (${how}, ${lengthName(m.duration)})? Pick a time here: ${p.link}`;
    return [element("div", { className: "share" }, element("small", { textContent: "Their link to the meeting:" }), box,
      element("div", { className: "actions" }, copyButton("Copy link", p.link, box), copyButton("Copy text to share", text, box)))];
  }

  // ---- Status cards ----

  const dayTime = ms => new Date(ms).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const times = slots => slots.map(slotText).join("; ");

  // What one person has done, as [a short label, its colour, the rest of what is known].
  function personStatus(p) {
    const at = p.answered ? ` on ${dayTime(p.answered)}` : "";
    const seen = p.viewed ? `Opened their page on ${dayTime(p.viewed)}.` : "";
    const length = `, for ${lengthName(p.duration)}`;
    if (p.answer === "yes") return ["Picked a time", "good", `Answered${at}${length}: ${times(p.slots)}`];
    if (p.answer === "no") return ["Declined", "bad", `Answered${at}.`];
    if (p.answer === "counter") return ["Proposed other times", "warn", `Answered${at}${length}: ${times(p.slots)}`];
    return p.viewed ? ["Viewed, no answer", "warn", seen] : ["Not viewed", "", ""];
  }

  // What came of the reminders to one person.
  function reminderResponse(m, p, g) {
    if (!p.reminded.length) return "";
    const before = time => p.reminded.filter(r => r <= time).length;
    const which = n => p.reminded.length > 1 ? `reminder ${n}` : "the reminder";
    if (p.answered && before(p.answered)) return `Answered after ${which(before(p.answered))}`;
    const other = g.by && g.by !== p.email && m.people.find(o => o.email === g.by)?.answered;
    if (other && before(other)) return `${g.by} answered for the group after a reminder`;
    if (p.seen > p.reminded.at(-1)) return "Opened their page since the last reminder, no answer";
    return "No response to the reminders yet";
  }

  // Every reminder that has gone to one person, with its date and time.
  const sentAt = ms => new Date(ms).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
  function remindersSent(p) {
    if (!p.reminded.length) return p.in_charge ? [element("small", { className: "muted", textContent: "No reminders sent yet." })] : [];
    return [element("div", { className: "reminders-sent" }, element("small", { textContent: `Reminders sent (${p.reminded.length}):` }),
      element("ol", {}, ...p.reminded.map(ms => element("li", {}, element("small", { textContent: sentAt(ms) })))))];
  }

  function tally(m) {
    const count = test => m.people.filter(test).length;
    return [`${m.people.length} invited`, `${count(p => p.viewed || p.answer)} viewed`, `${count(p => p.answer === "yes")} picked a time`,
      `${count(p => p.answer === "counter")} proposed other times`, `${count(p => p.answer === "no")} declined`,
      `${count(p => !p.answer)} not answered`,
      ...(count(p => p.reminded.length) ? [`${count(p => p.reminded.length)} reminded, ${count(p => p.reminded.length && p.answered >= p.reminded[0])} of them answered`] : [])].join(" · ");
  }

  function groupBlock(m, g) {
    const people = m.people.filter(p => p.group === g.group);
    const said = { yes: "has picked a time", no: "has declined", counter: "has proposed other times" }[g.answer];
    const block = element("div", { className: "status-group" });
    if (m.groups.length > 1 || people.length > 1) {
      block.append(element("h3", { textContent: `${m.groups.length > 1 ? `Group ${g.group}` : "The group"} ${said ? `${said} (latest answer, from ${g.by})` : "has not answered"}` }));
    }
    block.append(element("ul", { className: "items" }, ...people.map(p => {
      const [label, colour, more] = personStatus(p);
      const notes = [p.in_charge && "In charge", p.stopped && (p.ask === "asked" ? "Stopped your emails; asked to allow them" : "Stopped your emails"), reminderResponse(m, p, g)].filter(Boolean).join(" · ");
      return element("li", { className: "status-person" }, element("strong", { textContent: p.email }),
        element("span", { className: `badge ${colour}`, textContent: label }),
        element("small", { className: "muted", textContent: [more, notes].filter(Boolean).join(" · ") }),
        ...remindersSent(p), ...shareLink(m, p), ...(p.ask === "can" ? [askButton(p.email)] : []));
    })));
    if (g.answer !== "counter" || m.status !== "open") return block;
    const actions = element("div", { className: "actions" });
    const start = g.free.find(([a, b]) => b - a >= g.duration && a * 60000 > Date.now())?.[0];
    if (m.groups.length === 1 && start) actions.append(button(`Accept ${slotText([start, start + g.duration])}`, async () => {
      if (await post(`/api/invites/${m.id}/accept`, { start })) { list(); store.refresh(true); }
    }, { className: "primary" }));
    actions.append(button("Send these times to everyone", () => reuse(m, g.slots, g.duration)));
    block.append(actions);
    return block;
  }

  function card(m) {
    const how = { video: "Video call", "in-person": "In person", phone: "Phone call" }[m.mode];
    const status = m.expired ? "Expired" : { open: m.clash ? "No time suits everyone" : "Waiting for answers", confirmed: m.start && `Confirmed: ${slotText([m.start, m.start + m.duration])}`,
      cancelled: "Cancelled", replaced: "Replaced by a newer invitation" }[m.status];
    const confirmed = m.status === "confirmed" && m.start ? [m.start, m.start + m.duration] : null;
    const node = element("section", { className: "card status-card" }, element("h3", { textContent: status }),
      element("p", { className: "muted", textContent: `${how}, ${lengthName(m.duration)}. Sent ${dayTime(m.created)}. First proposed: ${slotText(m.proposed[0])}. ${m.remind_most === 1 ? "One reminder" : "Two reminders"} a week, at ${clock(m.remind_at)}.` }),
      element("div", { className: "proposal-head" }, element("h4", { textContent: confirmed ? "Times proposed to them and time confirmed" : "Times proposed to them" }),
        ...(m.editable ? [button("Edit proposal", () => edit(m))] : [])), ...(m.standing.length ? [miniCalendar(m.standing, confirmed)] : []),
      ...(String(m.standing) === String(m.proposed) ? [] : [element("p", { className: "muted",
        textContent: m.standing.length ? "Times since taken by another meeting are left out." : "All the times proposed have since been taken by other meetings." })]),
      ...(confirmed ? [element("p", { className: "legend muted" },
        element("span", {}, element("i", { className: "key-proposed" }), "Proposed"), element("span", {}, element("i", { className: "key-confirmed" }), "Confirmed"))] : []),
      element("p", { textContent: tally(m) }),
      ...(m.copy_viewed ? [element("p", { className: "muted", textContent: `You viewed your emailed copy on ${dayTime(m.copy_viewed)}.` })] : []), ...(m.finished ? [] : [element("p", { className: "muted", textContent: "Send each person’s link only to them, in a private message: whoever opens it can answer as them." })]),
      ...m.groups.map(g => groupBlock(m, g)));
    node.dataset.id = m.id;
    if (m.finished) node.append(button("Remove", async () => {
      if (confirm("Remove this card from your list? Nobody is emailed, and your Plan page is not changed.") && await post(`/api/invites/${m.id}/remove`, {})) list();
    }));
    else node.append(button("Cancel meeting", async () => {
      if (confirm("Cancel this meeting and email everyone invited?") && await post(`/api/invites/${m.id}/cancel`, {})) { list(); store.refresh(true); }
    }));
    return node;
  }

  // Redrawn only when something has changed, so as not to disturb what is being read or copied.
  let drawn = "";
  async function list() {
    const response = await fetch("/api/invites").catch(() => null);
    if (!response?.ok) return;
    const body = await response.text();
    if (body === drawn) return;
    drawn = body;
    const { meetings } = JSON.parse(body);
    proposals = meetings;
    shadeProposed();
    $("none").hidden = meetings.length > 0;
    $("sent").replaceChildren(...meetings.map(card));
  }
  list();
  addEventListener("focus", list);
  setInterval(() => { if (document.visibilityState === "visible") { list(); check(); } }, 20000); // Painted times pass, too.
}
