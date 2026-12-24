// Shields: the groups in the Shepherds page's Shields tab, and a goal's own limits on its page.
(() => {
const $ = id => document.getElementById(id);
// Where the state of the extension is said: in the Shields tab, or on a goal's page.
const note = () => $("shield-status") || $("status");
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const TRASH = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" ' +
  'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M5 7l1 13h12l1-13M9 7V4h6v3"/></svg>';
let loaded = false;
let usage;
let saving = false;
let dailyLimit;
let breaksPerDay = 6;
let longLimit = null;
let suggestions = [];
// Includes the limits of goals not shown here, so that saving keeps them.
let goalLimits;
let groups;
// The settings the page shows, as JSON.
let drawn;
// This runs in the Shields tab, and on a goal's page for that goal's shields.
const goalPage = !!document.getElementById("goal-shield");
// Every topic by id. Groups and goals list ids, so an edit shows in all of them.
const topics = new Map();
// False for an extension that hasn't been reloaded, which would drop allowed sites.
let allowLists = false;
const GOAL_KINDS = ["topics", "sites", "allowed"];

function element(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

const splitPhrases = text => text.split(",").map(p => p.trim()).filter(Boolean);
const warningItems = phrases => phrases.map(phraseWarning).filter(Boolean).map(text => element("li", { textContent: text }));

// "https://www.reddit.com/r/x" -> "reddit.com", or "" if it isn't a website.
function domainOf(text, youtubeToo) {
  const host = text.trim().toLowerCase().replace(/^https?:\/\//, "").split(/[/?#:]/)[0].replace(/^www\./, "");
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host) && !/(^|\.)(minclutter\.com|goalshepherd\.(com|in))$/.test(host) &&
    (youtubeToo || !/(^|\.)youtube\.com$/.test(host)) ? host : "";
}

// Describes a saved time slot, in any group, that clashes with this one.
function overlapping(slot, editing) {
  for (const card of $("groups").children) {
    const item = [...card.querySelector(".windows").children]
      .find(other => other !== editing && windowsOverlap(slot, other.value_));
    if (item) return `${item.value_.start} to ${item.value_.end} in "${card.value_}"`;
  }
  return null;
}

// How each kind of restriction is edited, read back and described.
const KINDS = {
  windows: {
    blank: { days: [1, 2, 3, 4, 5], start: "09:00", end: "18:00" },
    fields: () =>
      "<div class=\"holiday-days\">" + DAYS.map((d, i) => `<label class="switch small"><span>${d}</span><input type="checkbox" role="switch" value="${i}"></label>`).join("") + "</div>" +
      '<p>From <input type="time" class="start" required> to <input type="time" class="end" required></p>',
    fill(form, w) {
      form.querySelectorAll("[type=checkbox]").forEach(c => (c.checked = w.days.includes(Number(c.value))));
      form.querySelector(".start").value = w.start;
      form.querySelector(".end").value = w.end;
    },
    read(form) {
      const days = [...form.querySelectorAll("[type=checkbox]:checked")].map(c => Number(c.value));
      const slot = { days, start: form.querySelector(".start").value, end: form.querySelector(".end").value };
      // With no day ticked the hours would never apply.
      const clash = slot.start && slot.end && overlapping(slot, form.item_);
      form.querySelector("[type=checkbox]").setCustomValidity(
        !days.length ? "Choose at least one day." : clash ? `These hours overlap ${clash}.` : "");
      return slot;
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
    // A saved item holds a topic's id; the add form starts from a blank topic.
    fill(form, value) {
      const t = topics.get(value) || value;
      form.querySelector(".name").value = t.name;
      form.querySelector(".phrases").value = t.phrases.join(", ");
    },
    read(form) {
      const input = form.querySelector(".name");
      const name = input.value.trim();
      const taken = [...topics].some(([id, t]) => id !== form.item_?.value_ && t.name.toLowerCase() === name.toLowerCase());
      input.setCustomValidity(taken ? "You already have a topic with this name." : "");
      return { name, phrases: splitPhrases(form.querySelector(".phrases").value) };
    },
    // Stores the topic and returns its id, which is what the item holds.
    commit(data, id = crypto.randomUUID()) {
      topics.set(id, data);
      return id;
    },
    describe(id) {
      const t = topics.get(id);
      return [element("strong", { textContent: t.name }),
        element("span", { className: "muted", textContent: t.phrases.join(", ") || "No extra keyphrases" }),
        element("ul", { className: "warnings" }, ...warningItems([t.name, ...t.phrases]))];
    },
    label: id => topics.get(id).name,
  },
};

// Allowed sites are edited like restricted ones, but may include YouTube.
KINDS.allowed = {
  ...KINDS.sites,
  fields: () => KINDS.sites.fields().replace("reddit.com", "wikipedia.org"),
  read(form) {
    const input = form.querySelector(".site");
    const site = domainOf(input.value, true);
    input.setCustomValidity(site ? "" : "Enter a website such as wikipedia.org.");
    return site;
  },
};

// Shows the list that matches the card's switch.
function showMode(card) {
  const only = card.querySelector(".allow-only").checked;
  card.querySelector(".sites-title").textContent = only ? "Allowed sites" : "Restricted sites";
  card.querySelector(".restrict-mode").hidden = only;
  card.querySelector(".allow-mode").hidden = !only;
}

// A form for one restriction, used both for adding and for editing.
function editor(kind, value, submitLabel, onSubmit, item) {
  // Validated on submit only, since another slot's removal can lift a clash.
  const form = element("form", { className: "editor", noValidate: true });
  form.item_ = item;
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

// Asks, in red, before deleting something.
function confirmation(label, onDelete, onCancel) {
  const cancel = element("button", { type: "button", textContent: "Cancel", onclick: onCancel });
  const confirm = element("button", { type: "button", className: "danger", textContent: "Delete", onclick: onDelete });
  const question = element("span", { textContent: `Delete ${label}?` });
  return [element("span", { className: "confirm", role: "alert" }, question, confirm, cancel), cancel];
}

function removeButton(label, onclick) {
  const button = element("button", { type: "button", className: "icon", title: "Remove", onclick });
  button.innerHTML = TRASH;
  button.setAttribute("aria-label", `Remove ${label}`);
  return button;
}

// A saved restriction: read-only until Edit is pressed.
function addItem(kind, value, list) {
  const item = element("li", { className: "item" });
  item.value_ = value;

  item.view_ = view;

  function view() {
    const details = element("span", { className: "details" }, ...KINDS[kind].describe(item.value_));
    const edit = element("button", { type: "button", textContent: "Edit", onclick: change });
    const remove = removeButton(KINDS[kind].label(item.value_), confirmRemove);
    item.replaceChildren(element("div", { className: "row" }, details, edit, remove));
  }

  function change() {
    const form = editor(kind, item.value_, "Done", data => {
      item.value_ = KINDS[kind].commit?.(data, item.value_) ?? data;
      view();
      save();
    }, item);
    form.querySelector(".actions").append(element("button", { type: "button", textContent: "Cancel", onclick: view }));
    item.replaceChildren(form);
  }

  function confirmRemove() {
    view();
    // Removing from the topic library deletes the topic from every group and goal.
    const everywhere = list.id === "library";
    const label = `"${KINDS[kind].label(item.value_)}"${everywhere ? " from every group and goal" : ""}`;
    const [strip, cancel] = confirmation(label, () => {
      if (everywhere) deleteTopic(item.value_);
      item.remove();
      save();
    }, view);
    item.append(strip);
    cancel.focus();
  }

  view();
  list.append(item);
}

function showAddForm(kind, card) {
  const form = editor(kind, KINDS[kind].blank, "Add", data => {
    const value = KINDS[kind].commit?.(data) ?? data;
    // The library lists every topic by itself.
    if (card !== document) addItem(kind, value, card.querySelector(`.${kind}`));
    showAddForm(kind, card);
    save();
  });
  card.querySelector(kind === "topics" && card === document ? ".add-library" : `.add-${kind}`).replaceChildren(form);
}

function deleteTopic(id) {
  for (const item of document.querySelectorAll(".topics > li")) if (item.value_ === id) item.remove();
  topics.delete(id);
}

// Brings the library and every card up to date with the topics. Items being
// edited are left as they are.
function showTopics() {
  if (!goalPage) {
    const listed = values($("library"));
    for (const id of topics.keys()) if (!listed.includes(id)) addItem("topics", id, $("library"));
  }
  for (const item of document.querySelectorAll(".topics > li, #library > li")) {
    if (!item.querySelector("form, .confirm")) item.view_();
  }
  for (const card of document.querySelectorAll(".group")) {
    const list = card.querySelector(".topics");
    const unused = [...topics].filter(([id]) => !values(list).includes(id));
    card.querySelector(".existing-topics").hidden = !unused.length;
    card.querySelector(".choices").replaceChildren(...unused.map(([id, t]) =>
      element("button", { type: "button", textContent: `+ ${t.name}`, onclick: () => {
        addItem("topics", id, list);
        save();
      } })));
  }
}

// The group's name, with Edit and Remove.
function showName(card) {
  const head = card.querySelector(".group-head");
  const name = element("h2", { className: "details", textContent: card.value_ });
  const edit = element("button", { type: "button", textContent: "Edit", onclick: () => {
    const input = element("input", { value: card.value_, required: true, pattern: ".*\\S.*", ariaLabel: "Group name" });
    const form = element("form", { className: "actions" }, input,
      element("button", { className: "primary", textContent: "Done" }),
      element("button", { type: "button", textContent: "Cancel", onclick: () => showName(card) }));
    form.onsubmit = event => {
      event.preventDefault();
      card.value_ = input.value.trim();
      showName(card);
      save();
    };
    head.replaceChildren(form);
    input.focus();
  } });
  const remove = removeButton(`group ${card.value_}`, () => {
    showName(card);
    const [strip, cancel] = confirmation(`"${card.value_}" and everything in it`, () => {
      card.remove();
      save();
    }, () => showName(card));
    head.append(strip);
    cancel.focus();
  });
  head.replaceChildren(element("div", { className: "row" }, name, edit, remove));
}

function groupCard(group, kinds) {
  const card = $("group-template").content.firstElementChild.cloneNode(true);
  card.value_ = group.name;
  card.kept_ = [...(group.keptSites || [])];
  const only = card.querySelector(".allow-only");
  only.checked = group.allowOnly === true;
  only.onchange = () => {
    showMode(card);
    save();
  };
  card.querySelector(".allow-switch").hidden = !allowLists;
  showMode(card);
  for (const kind of kinds) {
    (group[kind] || []).forEach(value => addItem(kind, value, card.querySelector(`.${kind}`)));
    showAddForm(kind, card);
  }
  // The add form and suggestions stay out of the way until asked for.
  const button = card.querySelector(".new-site");
  const adding = card.querySelector(".adding-site");
  button.onclick = () => {
    const open = adding.hidden;
    adding.hidden = !open;
    button.setAttribute("aria-expanded", open);
    button.textContent = open ? "Close" : "+ Add sites";
  };
  return card;
}

function addGroup(group) {
  const card = groupCard(group, Object.keys(KINDS));
  showName(card);
  $("groups").append(card);
}

// The shields of the goal whose page is open. Its name and hours are the goal's
// own, so only its topics and sites are edited here. A met goal has none.
function showGoal() {
  const goal = (store.get("goals") || []).find(g => g.id === location.hash.slice(1) && !g.met);
  $("goal-shield").hidden = !goal;
  $("goal-groups").replaceChildren();
  if (!goal || !goalLimits) return;
  const card = groupCard({ topics: [], sites: [], ...goalLimits[goal.id] }, GOAL_KINDS);
  card.goal_ = goal.id;
  card.querySelector(".group-head").append(element("h2", { textContent: "Shields" }),
    element("p", { className: "muted", textContent: "These limits apply during this goal's hours, on top of the groups in the Shepherds page's Shields tab. With any topic or listed site, YouTube Shorts and autoplay, and videos on Facebook, Instagram and X, are barred then too. Topics are shared: editing one changes it in every group and goal that uses it." }),
    ...(goal.inactive || !goal.slots.length ? [element("p", { className: "late",
      textContent: `${goal.inactive ? "This goal is inactive" : "This goal has no hours yet"}, so these limits don't apply.` })] : []));
  card.querySelector(".hours-part").remove();
  card.querySelector(".topics").previousElementSibling.textContent =
    "During this goal's hours, only YouTube videos whose titles mention one of these are shown, and only Facebook, Instagram and X posts whose text does. If your groups also limit topics, a video must match both.";
  card.querySelector(".restrict-mode > p").textContent = "Blocked during this goal's hours.";
  card.querySelector(".allow-mode > p").textContent =
    "During this goal's hours, these are the only sites you can visit, besides Goal Shepherd. Include any sign-in sites they need. Nothing is blocked until you add one.";
  $("goal-groups").append(card);
  showSuggestions();
  showTopics();
}

const post = msg => window.postMessage({ from: "minclutter-page", ...msg }, location.origin);
const values = list => [...list.children].map(item => item.value_);
const readCard = (card, kinds) => ({
  keptSites: card.kept_,
  allowOnly: card.querySelector(".allow-only").checked,
  ...Object.fromEntries(kinds.map(kind => [kind, values(card.querySelector(`.${kind}`))])),
});
const readGroups = () => [...$("groups").children].map(card => ({ name: card.value_, ...readCard(card, Object.keys(KINDS)) }));
// A goal's page changes only that goal's limits; the groups and budgets go back as last received.
const readGoals = () => ({ ...goalLimits,
  ...Object.fromEntries([...$("goal-groups").children].map(card => [card.goal_, readCard(card, GOAL_KINDS)])) });

// Watched and remaining, using the budgets as last saved.
function showUsage() {
  // An extension that hasn't been reloaded sends no counts.
  if (!usage) return;
  const tally = (watched, limit) => `${watched} watched, ${limit === null ? "no limit" : `${Math.max(0, limit - watched)} left`}`;
  $("used-shorts").textContent = tally(usage.shorts, dailyLimit);
  $("used-long").textContent = tally(usage.long, longLimit);
  $("shield-today").hidden = false;
}

// The break button, its countdown and the last week's breaks, newest day first.
// The limits match the extension's, which enforces them.
let breaks;
function showBreaks() {
  // An extension that hasn't been reloaded can't take breaks.
  if (!breaks) return;
  const now = Date.now();
  const left = Math.ceil((Math.max(0, ...breaks) + 5 * 60000 - now) / 1000);
  const days = new Map();
  for (const start of [...breaks].sort((a, b) => b - a)) {
    if (now - start > 7 * 24 * 60 * 60 * 1000) continue;
    const day = new Date(start).toDateString();
    days.set(day, [...(days.get(day) || []), new Date(start).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })]);
  }
  const today = days.get(new Date().toDateString())?.length || 0;
  $("take-break").disabled = left > 0 || today >= breaksPerDay || !$("enabled").checked;
  $("break-timer").hidden = left <= 0;
  $("break-left").textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
  $("break-count").textContent = `${today} of ${breaksPerDay} breaks taken today.`;
  const log = [...days].map(([day, times]) => element("li", { className: "item",
    textContent: `${day.slice(0, -5)}: ${times.length} (${times.reverse().join(", ")})` }));
  // Redrawn only when it changes, as this runs every second.
  const text = log.map(item => item.textContent).join();
  if ($("break-log").dataset.shown !== text) {
    $("break-log").replaceChildren(...log);
    $("break-log").dataset.shown = text;
  }
  $("breaks").hidden = false;
}
// Asks about each frequently visited site until the user has answered.
function showSuggestions() {
  for (const card of document.querySelectorAll(".group")) {
    const decided = [...values(card.querySelector(".sites")), ...card.kept_];
    const open = suggestions.filter(s => !decided.includes(s.domain)).slice(0, 8);
    card.querySelector(".suggested").replaceChildren(...open.map(({ domain, visits }) => {
      const answer = act => () => {
        act();
        save();
      };
      const details = element("span", { className: "details" }, element("strong", { textContent: domain }),
        element("span", { className: "muted", textContent: `${visits} visits` }));
      const restrict = element("button", { type: "button", className: "primary", textContent: "Restrict",
        onclick: answer(() => addItem("sites", domain, card.querySelector(".sites"))) });
      const keep = element("button", { type: "button", textContent: "No thanks",
        onclick: answer(() => card.kept_.push(domain)) });
      return element("li", { className: "item" }, element("div", { className: "row" }, details, restrict, keep));
    }));
    card.querySelector(".suggestions").hidden = !open.length;
  }
}

function save() {
  saving = true;
  note().textContent = "Saving…";
  showSuggestions();
  showTopics();
  if (goalPage) goalLimits = readGoals();
  post({ type: "save", settings: { dailyLimit, longLimit, breaksPerDay, topicLibrary: [...topics].map(([id, t]) => ({ id, ...t })), groups: goalPage ? groups : readGroups(), ...(goalLimits && { goalLimits }) } });
}

// Shows the settings as the extension has them.
function draw(settings) {
  drawn = JSON.stringify(settings);
  ({ dailyLimit, groups, goalLimits } = settings);
  breaksPerDay = settings.breaksPerDay ?? 6;
  longLimit = settings.longLimit ?? null;
  topics.clear();
  for (const { id, ...topic } of settings.topicLibrary) topics.set(id, topic);
  if (goalPage) return showGoal();
  $("breaks-per-day").value = breaksPerDay;
  $("limit").value = dailyLimit;
  $("long-limit").value = longLimit ?? "";
  $("groups").replaceChildren();
  $("library").replaceChildren();
  groups.forEach(addGroup);
  showSuggestions();
  showTopics();
  showAddForm("topics", document);
}

window.addEventListener("message", event => {
  const msg = event.data;
  if (event.source !== window || !msg || msg.from !== "minclutter-extension" || !msg.settings) return;
  const saved = saving;
  if (saving) note().textContent = "Saved.";
  else if (!loaded) note().textContent = "Connected to the extension.";
  saving = false;
  if (!goalPage) {
    // An extension that hasn't been reloaded doesn't report the switch.
    if (typeof msg.enabled === "boolean") {
      $("enabled").checked = msg.enabled;
      $("toggle").hidden = false;
    }
    // An extension that hasn't been reloaded doesn't report this setting.
    if (typeof msg.allowAutoplay === "boolean") {
      $("autoplay").checked = !msg.allowAutoplay;
      $("autoplay-card").hidden = false;
    }
    usage = msg.usage;
    breaks = msg.breaks;
    showBreaks();
  }
  // Saving from this page would lose settings held by an out-of-date extension.
  if (!msg.settings.groups || !msg.settings.topicLibrary) {
    note().textContent = "Reload the Goal Shepherd extension, then reload this page.";
    return;
  }
  allowLists = msg.allowLists === true;
  suggestions = msg.suggestions || [];
  if (!goalPage) $("breaks-per-day").max = msg.maxBreaks ?? 16;
  if (saved) drawn = JSON.stringify(msg.settings);
  // Drawn at first, and again if changed elsewhere (another tab, page or device).
  else if (JSON.stringify(msg.settings) !== drawn) draw(msg.settings);
  loaded = true;
  // An extension that hasn't been reloaded can't hold goals' limits.
  if (goalPage) {
    note().hidden = !!goalLimits && !saved;
    if (!goalLimits) note().textContent = "Reload the Goal Shepherd extension to set limits for your goals.";
    return;
  }
  showUsage();
  $("settings").hidden = false;
  $("restrictions").hidden = false;
});

// The same settings are edited here and on other pages, so ask again on return.
addEventListener("focus", () => post({ type: "get" }));

if (goalPage) {
  addEventListener("hashchange", showGoal);
  // The goal's state or hours changed, here or elsewhere.
  let seen;
  const shownGoal = () => JSON.stringify((store.get("goals") || []).filter(g => g.id === location.hash.slice(1)).map(g => [g.met, g.inactive, g.slots]));
  const redraw = () => {
    if (shownGoal() !== seen) showGoal();
    seen = shownGoal();
  };
  addEventListener("store", event => { if (event.detail === "goals") redraw(); });
  // goals.js saves without an event, so look after anything done on the page.
  for (const type of ["click", "submit"]) addEventListener(type, () => setTimeout(redraw));
  showGoal();
  seen = shownGoal();
} else {
  $("enabled").onchange = () => post({ type: "toggle", enabled: $("enabled").checked });
  $("autoplay").onchange = () => post({ type: "autoplay", allow: !$("autoplay").checked });
  $("new-group").onsubmit = event => {
    event.preventDefault();
    addGroup({ name: $("group-name").value.trim(), windows: [], topics: [], sites: [] });
    $("group-name").value = "";
    save();
  };
  $("budget").onsubmit = event => {
    event.preventDefault();
    dailyLimit = Number($("limit").value);
    breaksPerDay = Number($("breaks-per-day").value);
    longLimit = $("long-limit").value === "" ? null : Number($("long-limit").value);
    save();
  };
  setInterval(showBreaks, 1000);
  $("take-break").onclick = () => post({ type: "break" });
}

// The extension's content script may attach after this page's script runs, so
// the first request can go unheard: ask again until it answers.
post({ type: "get" });
const asking = setInterval(() => {
  if (loaded) return clearInterval(asking);
  post({ type: "get" });
}, 500);
setTimeout(() => {
  clearInterval(asking);
  if (!loaded) note().textContent = "Still can't reach the extension. If it is installed, reload this page; otherwise install it first.";
}, 10000);
})();
