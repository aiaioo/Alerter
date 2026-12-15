// A Shepherd's card of settings, kept in the routine (store.js): each field is saved as soon
// as it is changed (saveFields, routine.js), and only this card's own fields. Uses element from
// routine.js.
//
//   agentCard({ id, keys, summary, build })
//     id       the card's element
//     keys     the routine's fields this card owns
//     summary  text shown above the rows
//     build    (draft, mark, redraw) => rows. "mark" saves a change; "redraw" saves one
//              and draws the card again.
// Gives back { refresh }, which updates the summary (a countdown moves on by itself).

function agentCard({ id, keys, summary, build }) {
  const pick = saved => Object.fromEntries(keys.map(k => [k, saved[k]]));
  let draft;
  const part = name => `${id}-${name}`;

  function draw() {
    draft = pick(routineOf(store.get("routine")));
    const mark = () => {
      saveFields({ ...routineOf(store.get("routine")), ...draft });
      $(part("summary")).textContent = summary(draft);
    };
    const redraw = () => { mark(); draw(); };
    $(id).replaceChildren(
      element("p", { id: part("summary"), textContent: summary(draft) }),
      ...build(draft, mark, redraw));
  }

  addEventListener("store", event => { if (event.detail === "routine") draw(); });
  draw();
  return { refresh: () => { const el = $(part("summary")); if (el) el.textContent = summary(draft); } };
}
