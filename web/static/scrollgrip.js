// Where the hours of a calendar can be scrolled, a grip is shown in their column, the leftmost: it is dragged to scroll
// them. A finger does that by itself; a mouse or pen is followed here, as it is for the strip beside the calendar that scrolls
// the page. Used by the Plan and meeting calendars.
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

  // Follows a mouse or pen that has taken hold of a grip: moved(how far down it has gone) does the scrolling.
  function follow(down, moved) {
    down.preventDefault();
    const move = event => moved(event.clientY - down.clientY);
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
  }
  const taken = down => down.button === 0 && down.pointerType !== "touch";

  grid.addEventListener("pointerdown", down => {
    const scroller = down.target.closest(".scroll.scrollable .hours")?.closest(".scroll");
    if (!scroller || !taken(down)) return;
    const top = scroller.scrollTop;
    follow(down, by => { scroller.scrollTop = top - by; });
  });

  // The strip beside the calendar, on a narrow screen, scrolls the page. The pointer is measured on the screen, which stays
  // put as the page moves under it.
  document.querySelector(".page-grip")?.addEventListener("pointerdown", down => {
    if (!taken(down)) return;
    const top = scrollY;
    follow(down, by => scrollTo({ top: top - by, behavior: "instant" }));
  });
})();
