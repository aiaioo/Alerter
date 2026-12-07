const params = new URLSearchParams(location.search);
const until = Number(params.get("until"));
if (params.get("reason") === "site") {
  document.getElementById("heading").textContent = `${params.get("site")} is not allowed during restricted hours`;
  document.getElementById("lead").textContent = "Restricted hours end in";
  document.getElementById("back").hidden = true;
}
if (params.get("reason") === "long") {
  document.getElementById("heading").textContent = "Your long video budget is used up";
}
if (params.get("reason") === "hours") {
  document.getElementById("heading").textContent = "Shorts are not allowed during restricted hours";
  document.getElementById("lead").textContent = "Restricted hours end in";
}
function tick() {
  const s = Math.max(0, Math.ceil((until - Date.now()) / 1000));
  document.getElementById("timer").textContent =
    [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60].map(n => String(n).padStart(2, "0")).join(":");
}
setInterval(tick, 1000);
tick();
