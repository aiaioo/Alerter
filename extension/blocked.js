const until = Number(new URLSearchParams(location.search).get("until"));
function tick() {
  const s = Math.max(0, Math.ceil((until - Date.now()) / 1000));
  document.getElementById("timer").textContent =
    [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60].map(n => String(n).padStart(2, "0")).join(":");
}
setInterval(tick, 1000);
tick();
