// A Shepherd's card of settings, kept in the routine (store.js) but saved on its own:
// pressing Save here keeps the Waker Shepherd's unsaved changes out of it, and theirs
// out of this. Uses element, button from routine.js.
//
//   agentCard({ id, keys, summary, build })
//     id       the card's element
//     keys     the routine's fields this card owns
//     summary  text shown above the rows, from the draft
//     build    (draft, mark, redraw) => rows. "mark" notes an unsaved change; "redraw"
//              notes one and draws the card again.
// Gives back { refresh }, which updates the summary (a countdown moves on by itself).

function agentCard({ id, keys, summary, build, saveLabel = "Save" }) {
  const pick = saved => Object.fromEntries(keys.map(k => [k, saved[k]]));
  let draft = pick(routineOf(store.get("routine")));
  let unsaved = false;
  const part = name => `${id}-${name}`;

  function showState(text) {
    const state = $(part("state")), discard = $(part("discard"));
    state.textContent = text || (unsaved ? "You have unsaved changes." : "All changes are saved.");
    state.className = unsaved ? "late" : "muted";
    discard.hidden = !unsaved;
  }

  function draw() {
    if (!unsaved) draft = pick(routineOf(store.get("routine")));
    const mark = () => { unsaved = true; showState(); };
    const redraw = () => { unsaved = true; draw(); };
    $(id).replaceChildren(
      element("p", { id: part("summary"), textContent: summary(draft) }),
      ...build(draft, mark, redraw),
      element("div", { className: "routine-save" },
        button(saveLabel, () => {
          store.set("routine", { ...routineOf(store.get("routine")), ...draft });
          unsaved = false;
          draw();
          showState("Saved.");
        }, { className: "primary" }),
        button("Discard changes", () => { unsaved = false; draw(); }, { id: part("discard"), hidden: !unsaved }),
        element("span", { id: part("state"), role: "status" })));
    showState();
  }

  addEventListener("store", event => { if (event.detail === "routine") draw(); });
  draw();
  return { refresh: () => { const el = $(part("summary")); if (el) el.textContent = summary(draft); } };
}
