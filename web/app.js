const $ = id => document.getElementById(id);
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
let loaded = false;
let saving = false;

function addWindow(w = { days: [1, 2, 3, 4, 5], start: "09:00", end: "18:00" }) {
  const row = document.createElement("fieldset");
  row.innerHTML =
    DAYS.map((d, i) => `<label><input type="checkbox" value="${i}">${d}</label>`).join("") +
    '<p>From <input type="time" class="start" required> to <input type="time" class="end" required> ' +
    '<button type="button">Remove</button></p>';
  row.querySelectorAll("[type=checkbox]").forEach(c => (c.checked = w.days.includes(Number(c.value))));
  row.querySelector(".start").value = w.start;
  row.querySelector(".end").value = w.end;
  row.querySelector("button").onclick = () => row.remove();
  $("windows").append(row);
}

const post = msg => window.postMessage({ from: "mindistance-page", ...msg }, location.origin);

window.addEventListener("message", event => {
  const msg = event.data;
  if (event.source !== window || !msg || msg.from !== "mindistance-extension") return;
  if (saving) $("status").textContent = "Saved.";
  else if (!loaded) $("status").textContent = "Connected to the extension.";
  saving = false;
  if (loaded) return;
  loaded = true;
  $("limit").value = msg.settings.dailyLimit;
  msg.settings.windows.forEach(addWindow);
  $("form").hidden = false;
});

$("add").onclick = () => addWindow();
$("form").onsubmit = event => {
  event.preventDefault();
  saving = true;
  const windows = [...$("windows").children].map(row => ({
    days: [...row.querySelectorAll("[type=checkbox]:checked")].map(c => Number(c.value)),
    start: row.querySelector(".start").value,
    end: row.querySelector(".end").value,
  }));
  post({ type: "save", settings: { dailyLimit: Number($("limit").value), windows } });
};

post({ type: "get" });
setTimeout(() => {
  if (!loaded) $("status").textContent = "Extension not found. Install it, then reload this page.";
}, 1500);
