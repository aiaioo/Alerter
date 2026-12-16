// An invited person's page: paint the times that suit, out of those proposed or, instead,
// others that don't overlap them.

{
  const $ = id => document.getElementById(id);
  const data = JSON.parse($("meet").textContent);
  // Tells the sender the page has been opened.
  fetch(`/api/meet/${location.pathname.split("/")[2]}/seen`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }).catch(() => {});
  const offered = quartersOf(data.proposed), busy = quartersOf(data.busy), painted = new Set();
  const free = q => q * QUARTER_MS >= Date.now() && !busy.has(q);
  const kind = () => document.querySelector("input[name=kind]:checked")?.value;

  // The time zone times are shown in: this browser's, or one chosen, which is remembered.
  const own = shownZone;
  const all = [...new Set([own, data.zone, "UTC", ...(Intl.supportedValuesOf?.("timeZone") ?? [])])].sort();
  $("zone").replaceChildren(...all.map(z => new Option(`${z.replaceAll("_", " ")}${z === data.zone ? " (the sender’s)" : z === own ? " (yours)" : ""}`, z)));
  const kept = localStorage.getItem("meet-zone");
  if (all.includes(kept)) setZone(kept);
  $("zone").value = shownZone;

  // What was answered before is painted again; else a time pressed in the email.
  if (data.start) for (const q of quartersOf([[data.start, data.start + data.duration]])) painted.add(q);
  else if (data.answer && data.answer.answer !== "no") {
    for (const q of quartersOf(data.answer.slots)) painted.add(q);
    if (data.answer.answer === "counter" && data.open) document.querySelector("input[value=counter]").checked = true;
  }
  if (data.open && data.pick) {
    const picked = [...quartersOf([[Math.ceil(data.pick / 15) * 15, Math.ceil(data.pick / 15) * 15 + data.duration]])];
    if (picked.every(q => offered.has(q))) {
      painted.clear();
      picked.forEach(q => painted.add(q));
      document.querySelector("input[value=yes]").checked = true;
    }
  }

  function chosen() {
    if (!data.open) return;
    $("chosen").textContent = painted.size ? `Your times:\n${slotsOf(painted).map(slotText).join("\n")}` : "No times painted yet.";
    $("confirm").textContent = kind() === "counter" ? "Propose these times" : "Confirm these times";
  }

  const first = Math.min(...(painted.size ? painted : offered.size ? offered : [Date.now() / QUARTER_MS]));
  const calendar = paintCalendar({ busy, offered, painted, editable: data.open, start: dayKey(first * QUARTER_MS), onChange: chosen,
    canPaint: q => data.open && free(q) && offered.has(q) === (kind() === "yes") });
  chosen();

  if (data.open) {
    for (const radio of document.querySelectorAll("input[name=kind]")) radio.onchange = () => { painted.clear(); calendar.forget(); chosen(); };
    $("answer").onsubmit = event => {
      if (event.submitter?.value === "no") {
        if (!confirm("Decline this meeting?")) event.preventDefault();
        return;
      }
      $("slots").value = JSON.stringify(slotsOf(painted));
      // Enter or a script may submit with no button named.
      if (event.submitter?.value === "yes") event.submitter.value = kind();
    };
    if (location.hash === "#decline") $("decline").scrollIntoView();
  }
  function confirmed() {
    if ($("confirmed")) $("confirmed").textContent = `The meeting is confirmed for ${slotText([data.start, data.start + data.duration])} (${shownZone}).`;
  }
  confirmed();
  // The same moments stay painted; only the clock they are read on changes.
  $("zone").onchange = () => {
    setZone($("zone").value);
    localStorage.setItem("meet-zone", shownZone);
    calendar.show(dayKey(first * QUARTER_MS));
    chosen();
    confirmed();
  };
}
