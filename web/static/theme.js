// Day or night mode: follows the system until the user picks one. Loaded in
// <head> so the page never flashes the wrong colours.
(() => {
  const system = matchMedia("(prefers-color-scheme: dark)");
  const root = document.documentElement;
  // The account's choice, which the server puts on the page.
  let chosen = root.dataset.savedTheme;
  const label = () => {
    const button = document.getElementById("theme");
    if (button) button.textContent = root.dataset.theme === "dark" ? "☀ Day" : "☾ Night";
  };
  const apply = () => {
    root.dataset.theme = chosen || (system.matches ? "dark" : "light");
    label();
  };
  apply();
  system.addEventListener("change", apply);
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
