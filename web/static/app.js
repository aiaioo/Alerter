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

function addTopic(t = { name: "", phrases: [] }) {
  const row = document.createElement("fieldset");
  row.innerHTML =
    '<p><label>Topic <input class="name" placeholder="AI" required></label></p>' +
    '<p><label>Keyphrases, separated by commas<br><input class="phrases" size="50" placeholder="artificial intelligence, LLM"></label></p>' +
    '<ul class="warnings" aria-live="polite"></ul><button type="button">Remove</button>';
  const name = row.querySelector(".name");
  const phrases = row.querySelector(".phrases");
  name.value = t.name;
  phrases.value = t.phrases.join(", ");
  const check = () => {
    const items = [name.value, ...phrases.value.split(",")].map(p => p.trim()).filter(Boolean);
    row.querySelector(".warnings").replaceChildren(...items.map(phraseWarning).filter(Boolean).map(text => {
      const li = document.createElement("li");
      li.textContent = text;
      return li;
    }));
  };
  row.addEventListener("input", check);
  row.querySelector("button").onclick = () => row.remove();
  check();
  $("topics").append(row);
}

const post = msg => window.postMessage({ from: "minclutter-page", ...msg }, location.origin);

window.addEventListener("message", event => {
  const msg = event.data;
  if (event.source !== window || !msg || msg.from !== "minclutter-extension") return;
  if (saving) $("status").textContent = "Saved.";
  else if (!loaded) $("status").textContent = "Connected to the extension.";
  saving = false;
  // An extension that hasn't been reloaded doesn't report the switch.
  if (typeof msg.enabled === "boolean") {
    $("enabled").checked = msg.enabled;
    $("toggle").hidden = false;
  }
  if (loaded) return;
  loaded = true;
  $("limit").value = msg.settings.dailyLimit;
  msg.settings.windows.forEach(addWindow);
  // An extension that hasn't been reloaded sends no topics.
  (msg.settings.topics || []).forEach(addTopic);
  $("form").hidden = false;
});

$("enabled").onchange = () => post({ type: "toggle", enabled: $("enabled").checked });
$("add").onclick = () => addWindow();
$("add-topic").onclick = () => addTopic();
$("form").onsubmit = event => {
  event.preventDefault();
  saving = true;
  const windows = [...$("windows").children].map(row => ({
    days: [...row.querySelectorAll("[type=checkbox]:checked")].map(c => Number(c.value)),
    start: row.querySelector(".start").value,
    end: row.querySelector(".end").value,
  }));
  const topics = [...$("topics").children].map(row => ({
    name: row.querySelector(".name").value,
    phrases: row.querySelector(".phrases").value.split(","),
  }));
  post({ type: "save", settings: { dailyLimit: Number($("limit").value), windows, topics } });
};

post({ type: "get" });
setTimeout(() => {
  if (!loaded) $("status").textContent = "Extension not found. Install it, then reload this page.";
}, 1500);
