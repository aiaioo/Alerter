// The home page's section boxes are links whose text can be selected: a drag that
// selects in one ends in a click, which mustn't open the page.
for (const tile of document.querySelectorAll(".tile")) {
  tile.addEventListener("click", event => {
    const selected = getSelection();
    // Not for the keyboard (detail 0), which opens a box whatever is selected.
    if (event.detail && !selected.isCollapsed && selected.containsNode(tile, true)) event.preventDefault();
  });
}
