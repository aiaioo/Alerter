const $ = id => document.getElementById(id);
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const TRASH = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" ' +
  'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M5 7l1 13h12l1-13M9 7V4h6v3"/></svg>';
let loaded = false;
let usage;
let saving = false;
let dailyLimit;
let longLimit = null;
let keptSites = [];

function element(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

const splitPhrases = text => text.split(",").map(p => p.trim()).filter(Boolean);
const warningItems = phrases => phrases.map(phraseWarning).filter(Boolean).map(text => element("li", { textContent: text }));

// "https://www.reddit.com/r/x" -> "reddit.com", or "" if it isn't a website.
function domainOf(text) {
  const host = text.trim().toLowerCase().replace(/^https?:\/\//, "").split(/[/?#:]/)[0].replace(/^www\./, "");
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host) && !/(^|\.)(youtube|minclutter)\.com$/.test(host) ? host : "";
}

// How each kind of restriction is edited, read back and described.
const KINDS = {
  windows: {
    blank: { days: [1, 2, 3, 4, 5], start: "09:00", end: "18:00" },
    fields: () =>
      "<p>" + DAYS.map((d, i) => `<label class="day"><input type="checkbox" value="${i}">${d}</label>`).join("") + "</p>" +
      '<p>From <input type="time" class="start" required> to <input type="time" class="end" required></p>',
    fill(form, w) {
      form.querySelectorAll("[type=checkbox]").forEach(c => (c.checked = w.days.includes(Number(c.value))));
      form.querySelector(".start").value = w.start;
      form.querySelector(".end").value = w.end;
    },
    read(form) {
      const days = [...form.querySelectorAll("[type=checkbox]:checked")].map(c => Number(c.value));
      // With no day ticked the hours would never apply.
      form.querySelector("[type=checkbox]").setCustomValidity(days.length ? "" : "Choose at least one day.");
      return { days, start: form.querySelector(".start").value, end: form.querySelector(".end").value };
    },
    describe: w => [element("strong", { textContent: `${w.start} to ${w.end}` }),
      element("span", { className: "muted", textContent: w.days.map(d => DAYS[d]).join(", ") })],
    label: w => `${w.start} to ${w.end}`,
  },
  sites: {
    blank: "",
    fields: () => '<p><label>Website <input class="site" placeholder="reddit.com" required></label></p>',
    fill(form, site) {
      form.querySelector(".site").value = site;
    },
    read(form) {
      const input = form.querySelector(".site");
      const site = domainOf(input.value);
      input.setCustomValidity(site ? "" : "Enter a website such as reddit.com. YouTube is limited separately.");
      return site;
    },
    describe: site => [element("strong", { textContent: site })],
    label: site => site,
  },
  topics: {
    blank: { name: "", phrases: [] },
    fields: () =>
      '<p><label>Topic <input class="name" placeholder="AI" required pattern=".*\\S.*"></label></p>' +
      '<p><label>Keyphrases, separated by commas <input class="phrases" placeholder="artificial intelligence, LLM"></label></p>' +
      '<ul class="warnings" aria-live="polite"></ul>',
    fill(form, t) {
      form.querySelector(".name").value = t.name;
      form.querySelector(".phrases").value = t.phrases.join(", ");
    },
    read: form => ({ name: form.querySelector(".name").value.trim(), phrases: splitPhrases(form.querySelector(".phrases").value) }),
    describe: t => [element("strong", { textContent: t.name }),
      element("span", { className: "muted", textContent: t.phrases.join(", ") || "No extra keyphrases" }),
      element("ul", { className: "warnings" }, ...warningItems([t.name, ...t.phrases].filter(Boolean)))],
    label: t => t.name,
  },
};

// A form for one restriction, used both for adding and for editing.
function editor(kind, value, submitLabel, onSubmit) {
  const form = element("form", { className: "editor" });
  form.innerHTML = KINDS[kind].fields() + `<div class="actions"><button class="primary">${submitLabel}</button></div>`;
  KINDS[kind].fill(form, value);
  const refresh = () => {
    const data = KINDS[kind].read(form);
    form.querySelector(".warnings")?.replaceChildren(...warningItems([data.name, ...(data.phrases || [])].filter(Boolean)));
  };
  form.addEventListener("input", refresh);
  form.onsubmit = event => {
    event.preventDefault();
    const data = KINDS[kind].read(form);
    if (form.reportValidity()) onSubmit(data, form);
  };
  refresh();
  return form;
}

// A saved restriction: read-only until Edit is pressed.
function addItem(kind, value) {
  const item = element("li", { className: "item" });
  item.value_ = value;

  function view() {
    const details = element("span", { className: "details" }, ...KINDS[kind].describe(item.value_));
    const edit = element("button", { type: "button", textContent: "Edit", onclick: change });
    const remove = element("button", { type: "button", className: "icon", title: "Remove", onclick: confirmRemove });
    remove.innerHTML = TRASH;
    remove.setAttribute("aria-label", `Remove ${KINDS[kind].label(item.value_)}`);
    item.replaceChildren(element("div", { className: "row" }, details, edit, remove));
  }

  function change() {
    const form = editor(kind, item.value_, "Done", data => {
      item.value_ = data;
      view();
      save();
    });
    form.querySelector(".actions").append(element("button", { type: "button", textContent: "Cancel", onclick: view }));
    item.replaceChildren(form);
  }

  function confirmRemove() {
    view();
    const cancel = element("button", { type: "button", textContent: "Cancel", onclick: view });
    const confirm = element("button", { type: "button", className: "danger", textContent: "Delete", onclick: () => {
      item.remove();
      save();
    } });
    const question = element("span", { textContent: `Delete "${KINDS[kind].label(item.value_)}"?` });
    item.append(element("span", { className: "confirm", role: "alert" }, question, confirm, cancel));
    cancel.focus();
  }

  view();
  $(kind).append(item);
}

function showAddForm(kind) {
  const form = editor(kind, KINDS[kind].blank, "Add", data => {
    addItem(kind, data);
    showAddForm(kind);
    save();
  });
  $(`add-${kind}`).replaceChildren(form);
}

const post = msg => window.postMessage({ from: "minclutter-page", ...msg }, location.origin);
const values = kind => [...$(kind).children].map(item => item.value_);

// Watched and remaining, using the budgets as last saved.
function showUsage() {
  // An extension that hasn't been reloaded sends no counts.
  if (!usage) return;
  const tally = (watched, limit) => `${watched} watched, ${limit === null ? "no limit" : `${Math.max(0, limit - watched)} left`}`;
  $("used-shorts").textContent = tally(usage.shorts, dailyLimit);
  $("used-long").textContent = tally(usage.long, longLimit);
  $("today").hidden = false;
}

// Asks about each frequently visited site until the user has answered.
function showSuggestions(suggestions = []) {
  const decided = [...values("sites"), ...keptSites];
  const open = suggestions.filter(s => !decided.includes(s.domain));
  $("suggested").replaceChildren(...open.map(({ domain, visits }) => {
    const answer = act => () => {
      act();
      showSuggestions(suggestions);
      save();
    };
    const details = element("span", { className: "details" }, element("strong", { textContent: domain }),
      element("span", { className: "muted", textContent: `${visits} visits` }));
    const restrict = element("button", { type: "button", className: "primary", textContent: "Restrict",
      onclick: answer(() => addItem("sites", domain)) });
    const keep = element("button", { type: "button", textContent: "No thanks",
      onclick: answer(() => keptSites.push(domain)) });
    return element("li", { className: "item" }, element("div", { className: "row" }, details, restrict, keep));
  }));
  $("suggestions").hidden = !open.length;
}

function save() {
  saving = true;
  $("status").textContent = "Saving…";
  post({ type: "save", settings: { dailyLimit, longLimit, windows: values("windows"), sites: values("sites"), keptSites, topics: values("topics") } });
}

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
  // An extension that hasn't been reloaded doesn't report this setting.
  if (typeof msg.allowAutoplay === "boolean") {
    $("autoplay").checked = msg.allowAutoplay;
    $("autoplay-card").hidden = false;
  }
  usage = msg.usage;
  if (loaded) return showUsage();
  loaded = true;
  dailyLimit = msg.settings.dailyLimit;
  $("limit").value = dailyLimit;
  longLimit = msg.settings.longLimit ?? null;
  $("long-limit").value = longLimit ?? "";
  for (const kind of Object.keys(KINDS)) {
    (msg.settings[kind] || []).forEach(value => addItem(kind, value));
    showAddForm(kind);
  }
  keptSites = msg.settings.keptSites || [];
  showSuggestions(msg.suggestions);
  showUsage();
  $("settings").hidden = false;
});

$("enabled").onchange = () => post({ type: "toggle", enabled: $("enabled").checked });
$("autoplay").onchange = () => post({ type: "autoplay", allow: $("autoplay").checked });
// The add form and suggestions stay out of the way until asked for.
$("new-site").onclick = () => {
  const open = $("adding-site").hidden;
  $("adding-site").hidden = !open;
  $("new-site").setAttribute("aria-expanded", open);
  $("new-site").textContent = open ? "Close" : "+ Add sites";
};
$("budget").onsubmit = event => {
  event.preventDefault();
  dailyLimit = Number($("limit").value);
  longLimit = $("long-limit").value === "" ? null : Number($("long-limit").value);
  save();
};

post({ type: "get" });
setTimeout(() => {
  if (!loaded) $("status").textContent = "Extension not found. Install it, then reload this page.";
}, 1500);
