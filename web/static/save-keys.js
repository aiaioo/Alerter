// Ctrl+S (Command+S on a Mac) saves what is being worked on, instead of the browser saving the
// page: the form the cursor is in, or the open dialog's, or else the box the cursor is in (which
// saves as it is left, on the Shepherds page). Only a button that saves, adds, creates or renames
// is pressed this way, never one such as "Delete account" or "Sign out".
(() => {
  // A form's button for Ctrl+S, if it has one that shows.
  const saver = (form, words = /^(save|add|create|rename)\b/i) => form && !form.querySelector("input[type=password]")
    && [...form.querySelectorAll("button:not([type]), button[type=submit]")].find(b => words.test(b.textContent.trim()) && !b.disabled && b.offsetParent);

  addEventListener("keydown", event => {
    if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== "s") return;
    event.preventDefault();
    if (event.repeat) return;
    const at = document.activeElement;
    const form = at?.form || document.querySelector("dialog[open] form");
    let button = saver(form);
    if (button) return form.requestSubmit(button);
    if (at?.matches("input, select, textarea")) {
      // Leaving the box and coming back saves it as usual.
      const label = at.getAttribute("aria-label");
      at.blur();
      // Saving may have drawn the card again: the cursor goes to the new box.
      (at.isConnected ? at : label && document.querySelector(`[aria-label="${CSS.escape(label)}"]`))?.focus();
      return;
    }
    // With the cursor nowhere, the page's one form to be saved, if there is just one.
    const waiting = [...document.querySelectorAll("form")].map(f => saver(f, /^save\b/i)).filter(Boolean);
    if (waiting.length === 1) waiting[0].form.requestSubmit(waiting[0]);
  });
})();
