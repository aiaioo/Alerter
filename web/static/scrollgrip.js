// Where the hours of a calendar can be scrolled, a grip is shown in their column, the leftmost: it is dragged to scroll
// them. A finger does that by itself; a mouse or pen is followed here. Used by the Plan and meeting calendars.
(() => {
  const grid = document.getElementById("grid");
  if (!grid) return;
  const mark = () => {
    for (const node of grid.querySelectorAll(".scroll")) node.classList.toggle("scrollable", node.scrollHeight > node.clientHeight + 1);
  };
  // The calendar is drawn afresh when it changes, and has no size while it is put away.
  new MutationObserver(mark).observe(grid, { childList: true, subtree: true });
  new ResizeObserver(mark).observe(grid);
  addEventListener("resize", mark);
  mark();

  grid.addEventListener("pointerdown", down => {
    const scroller = down.target.closest(".scroll.scrollable .hours")?.closest(".scroll");
    if (!scroller || down.button !== 0 || down.pointerType === "touch") return;
    down.preventDefault();
    const top = scroller.scrollTop;
    const move = event => { scroller.scrollTop = top - (event.clientY - down.clientY); };
    const up = () => {
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", up);
      removeEventListener("pointercancel", up);
      document.documentElement.classList.remove("gripping");
    };
    addEventListener("pointermove", move);
    addEventListener("pointerup", up);
    addEventListener("pointercancel", up);
    document.documentElement.classList.add("gripping");
  });
})();
