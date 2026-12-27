// Where the hours of a calendar can be scrolled, a grip is shown in their column, the leftmost: it is dragged to scroll
// them. A finger does that by itself; a mouse or pen is followed here, as it is for the strip beside the calendar that scrolls
// the page. Used by the Plan and meeting calendars. Where the days are wider than a narrow screen, a grip below the rows that
// head them is dragged sideways in the same way.
(() => {
  const grid = document.getElementById("grid");
  if (!grid) return;
  const mark = () => {
    for (const node of grid.querySelectorAll(".scroll")) node.classList.toggle("scrollable", node.scrollHeight > node.clientHeight + 1);
    let sideways = false;
    for (const node of grid.querySelectorAll(".scroll")) {
      const more = node.scrollWidth - node.clientWidth, calendar = node.closest(".timegrid");
      // The grip for the days is longer than what is seen of it by as far as they can be scrolled.
      if (calendar) calendar.style.setProperty("--length", `${calendar.clientWidth + more}px`);
      sideways ||= more > 1;
    }
    grid.classList.toggle("sideways", sideways);
  };
  // The calendar is drawn afresh when it changes, and has no size while it is put away.
  new MutationObserver(mark).observe(grid, { childList: true, subtree: true });
  new ResizeObserver(mark).observe(grid);
  addEventListener("resize", mark);
  mark();

  // The rows above the hours go sideways with them. A row that the browser scrolls by itself, to show what has the focus,
  // passes that on to the hours.
  grid.addEventListener("scroll", ({ target }) => {
    const calendar = target.closest?.(".timegrid");
    if (!calendar) return;
    if (target.matches(".scroll")) calendar.style.setProperty("--across", `${target.scrollLeft}px`);
    else if (target.scrollLeft) {
      calendar.querySelector(".scroll").scrollLeft += target.scrollLeft;
      target.scrollLeft = 0;
    }
  }, true);

  // Follows a mouse or pen that has taken hold of a grip: moved(how far down it has gone, and how far across) does the scrolling.
  function follow(down, moved) {
    down.preventDefault();
    const move = event => moved(event.clientY - down.clientY, event.clientX - down.clientX);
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

  grid.addEventListener("pointerdown", down => {
    // A finger is followed here too, since the grip is outside what it would scroll.
    const scroller = down.target.closest(".side-grip")?.closest(".timegrid").querySelector(".scroll");
    if (!scroller || down.button !== 0) return;
    const left = scroller.scrollLeft;
    follow(down, (_, across) => { scroller.scrollLeft = left - across; });
  });

  // The strip beside the calendar, on a narrow screen, scrolls the page. The pointer is measured on the screen, which stays
  // put as the page moves under it.
  document.querySelector(".page-grip")?.addEventListener("pointerdown", down => {
    if (!taken(down)) return;
    const top = scrollY;
    follow(down, by => scrollTo({ top: top - by, behavior: "instant" }));
  });
})();
