// The Lull-to-sleep Shepherd's card: when to go to bed, and how to be told. The bed time
// is drawn as a line on the calendars. Uses agentCard (agentcard.js) and routine.js.

// How long until bed time, or that it has passed.
function untilBed(bed, now = new Date()) {
  const left = timeMinutes(bed) - (now.getHours() * 60 + now.getMinutes());
  if (left <= 0) return `Bed time (${bed}) has passed for today.`;
  const hours = Math.floor(left / 60), minutes = left % 60;
  return `Bed time is ${bed}, in ${hours ? `${hours} h ` : ""}${minutes} min.`;
}

const lull = agentCard({
  id: "lull",
  keys: ["bed", "bedSound", "bedRepeat"],
  saveLabel: "Save bed time",
  summary: draft => untilBed(draft.bed),
  build: (draft, mark, redraw) => [
    element("div", { className: "routine-row" }, element("span", { textContent: "Go to bed" }),
      timeInput("Bed time", draft.bed, v => { draft.bed = v; redraw(); }),
      soundSelect("bed-time sound", draft.bedSound, "Time to go to bed", v => { draft.bedSound = v; mark(); })),
    repeatBox("bed time", draft.bedRepeat, v => { draft.bedRepeat = v; mark(); }),
  ],
});
setInterval(lull.refresh, 30000);
