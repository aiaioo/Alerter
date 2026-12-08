// Day or night mode: day until the user picks night. Loaded in
// <head> so the page never flashes the wrong colours.
(() => {
  const root = document.documentElement;
  // The account's choice, which the server puts on the page.
  let chosen = root.dataset.savedTheme;
  const label = () => {
    const button = document.getElementById("theme");
    if (button) button.textContent = root.dataset.theme === "dark" ? "☀ Day" : "☾ Night";
  };
  const apply = () => {
    root.dataset.theme = chosen || "light";
    label();
  };
  apply();
  document.addEventListener("DOMContentLoaded", () => {
    label();
    document.getElementById("theme").onclick = () => {
      chosen = root.dataset.theme === "dark" ? "light" : "dark";
      apply();
      // Signed out, there is nowhere to keep the choice.
      if (typeof store !== "undefined") store.set("prefs", { ...store.get("prefs"), theme: chosen });
    };
  });
})();
