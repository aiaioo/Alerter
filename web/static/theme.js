// Day or night mode: follows the system until the user picks one. Loaded in
// <head> so the page never flashes the wrong colours.
(() => {
  const system = matchMedia("(prefers-color-scheme: dark)");
  const root = document.documentElement;
  const saved = () => localStorage.getItem("theme");
  const label = () => {
    const button = document.getElementById("theme");
    if (button) button.textContent = root.dataset.theme === "dark" ? "☀ Day" : "☾ Night";
  };
  const apply = () => {
    root.dataset.theme = saved() || (system.matches ? "dark" : "light");
    label();
  };
  apply();
  system.addEventListener("change", apply);
  document.addEventListener("DOMContentLoaded", () => {
    label();
    document.getElementById("theme").onclick = () => {
      localStorage.setItem("theme", root.dataset.theme === "dark" ? "light" : "dark");
      apply();
    };
  });
})();
