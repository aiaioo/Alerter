const $ = id => document.getElementById(id);
const TRASH = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" ' +
  'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M5 7l1 13h12l1-13M9 7V4h6v3"/></svg>';

// The saved pages live in the account, so this page needs nothing from the extension.
const items = () => store.get("queue") || [];
const save = list => { store.set("queue", list); show(); };

const DRAG_TYPE = "application/x-goalshepherd-resource";

// As the blocker sees it: a page is not restricted today if it is a resource of a goal that is active and has hours
// planned today.
const today = () => new Date().getDay();
const viewableToday = goal => isActive(goal) && goal.slots?.some(slot => slot.day === today());
const allowedToday = url => (store.get("goals") || []).some(goal => goal.videos?.includes(url) && viewableToday(goal));

// The goal whose content alone is shown, picked by clicking its capsule; one at a time.
let selected = new URLSearchParams(location.search).get("goal");
const select = id => { selected = selected === id ? null : id; showDrops(); show(); };

function card({ url, title, added, image, done }) {
  const date = new Date(added).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
  const link = element("a", { className: "name", href: url, textContent: title, target: "_blank", rel: "noopener noreferrer" });
  const time = store.get("content-time")?.ms?.[url];
  const meta = element("span", { className: "muted", textContent: `${new URL(url).hostname.replace(/^www\./, "")} · ${date}${time ? ` · ${spent(time)} spent` : ""}` });
  const item = element("li", { className: done ? "item done" : "item" });
  const word = /(^|\.)(youtube\.com|youtu\.be|vimeo\.com)$/.test(new URL(url).hostname) ? "watched" : "read";
  if (done) meta.textContent += ` · ✓\u00a0${word[0].toUpperCase()}${word.slice(1)}`;
  const show = () => {
    // The goals this page is already a resource of.
    const inGoals = (store.get("goals") || []).filter(goal => goal.videos?.includes(url));
    const remove = element("button", { type: "button", className: "icon", title: "Remove", ariaLabel: `Remove ${title}`, onclick: () => {
      const cancel = element("button", { type: "button", textContent: "Cancel", onclick: show });
      const confirm = element("button", { type: "button", className: "danger", textContent: "Delete",
        onclick: () => {
          if (inGoals.length) store.set("goals", (store.get("goals") || []).map(g => ({ ...g, videos: g.videos?.filter(v => v !== url) })));
          save(items().filter(i => i.url !== url));
        } });
      item.append(element("span", { className: "confirm", role: "alert" },
        element("span", { textContent: inGoals.length ? `Delete this from your queue and from ${inGoals.map(g => g.name).join(", ")}?` : "Delete this from your queue?" }), confirm, cancel));
      remove.disabled = true;
      cancel.focus();
    } });
    remove.innerHTML = TRASH;
    const tags = inGoals.map(goal => {
      const tag = element("a", { className: "goal-tag", href: `/goals/#${goal.id}`, textContent: goal.name,
        title: `A resource of ${goal.name}. Click to show only its content (Ctrl-click or Cmd-click opens the goal)`,
        // A plain click selects the goal here; the address still serves a new tab or window.
        onclick: event => { if (event.ctrlKey || event.metaKey || event.shiftKey || event.button) return; event.preventDefault(); select(goal.id); } });
      tag.style.setProperty("--goal", goal.colour || "var(--accent)");
      return tag;
    });
    item.classList.toggle("viewable", allowedToday(url));
    const free = allowedToday(url) ? [element("span", { className: "free-tag", textContent: "Viewable today",
      title: "A resource of a goal that is active today, so the blocker lets it through" })] : [];
    item.replaceChildren(thumbnail(url, image, title), link, ...free, ...(tags.length ? [element("div", { className: "goal-tags" }, ...tags)] : []),
      element("div", { className: "row" }, element("span", { className: "details" }, meta), remove));
    // The picture and links would otherwise start drags of their own.
    item.querySelectorAll("a, img").forEach(node => { node.draggable = false; });
  };
  show();
  item.draggable = true;
  item.ondragstart = event => {
    // Neither a link nor text, so that the browser doesn't offer to open it (in a split view, say).
    event.dataTransfer.setData(DRAG_TYPE, url);
    event.dataTransfer.effectAllowed = "copy";
    // A small label to drag, not the whole card, so that the goals stay in sight.
    const label = element("div", { className: "drag-label", textContent: title });
    document.body.append(label);
    event.dataTransfer.setDragImage(label, 12, 12);
    setTimeout(() => label.remove());
    $("goal-drops").classList.add("dragging");
  };
  item.ondragend = () => $("goal-drops").classList.remove("dragging");
  return item;
}

// Goals to drop a card on. A goal's resources are allowed while it is active.
function showDrops() {
  const goals = (store.get("goals") || []).filter(goal => !goal.met);
  $("goal-drops").hidden = !goals.length;
  $("drop-goals").replaceChildren(...goals.map(goal => {
    const chip = element("li", { className: `drop${goal.inactive ? " inactive" : ""}${goal.id === selected ? " selected" : ""}${viewableToday(goal) ? " viewable" : ""}`, textContent: goal.name,
      title: (viewableToday(goal) ? "Its content is viewable today. " : "") + (goal.id === selected ? "Click to show all content again" : `Click to show only the content of ${goal.name}` + (goal.inactive ? " (not active: its resources are allowed once it is)" : "")),
      tabIndex: 0, role: "button", ariaPressed: String(goal.id === selected), onclick: () => select(goal.id),
      onkeydown: event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); select(goal.id); } } });
    chip.style.setProperty("--goal", goal.colour || "var(--accent)");
    chip.ondragover = event => { event.preventDefault(); event.dataTransfer.dropEffect = "copy"; chip.classList.add("over"); };
    chip.ondragleave = () => chip.classList.remove("over");
    chip.ondrop = event => {
      event.preventDefault();
      chip.classList.remove("over");
      $("goal-drops").classList.remove("dragging");
      const url = event.dataTransfer.getData(DRAG_TYPE);
      if (!/^https?:\/\//.test(url)) return;
      const latest = store.get("goals") || [];
      if (latest.find(g => g.id === goal.id)?.videos?.includes(url)) return flash(chip, "Already there");
      store.set("goals", latest.map(g => g.id === goal.id ? { ...g, videos: [...(g.videos || []), url] } : g));
      show();
      flash(chip, "Added");
    };
    return chip;
  }));
}

function flash(chip, text) {
  const was = chip.textContent;
  chip.textContent = `${was} · ${text}`;
  setTimeout(() => { chip.textContent = was; }, 1500);
}

function show() {
  const goal = (store.get("goals") || []).find(g => g.id === selected);
  if (selected && !goal) selected = null;
  $("filter").hidden = !goal;
  $("filter-clear").hidden = !goal;
  if (goal) {
    $("filter-goal").textContent = goal.name;
    $("filter-goal").style.setProperty("--goal", goal.colour || "var(--accent)");
  }
  const list = items().filter(item => /^https?:\/\//.test(item.url) && (!goal || goal.videos?.includes(item.url))).sort((a, b) => b.added - a.added);
  $("queue").replaceChildren(...list.map(card));
  $("empty").hidden = list.length > 0;
}
$("filter-clear").onclick = () => select(selected);
show();
addEventListener("store", event => { if (event.detail === "queue" || event.detail === "content-time") show(); });

// Every web resource of a goal is Content too, including those added before this was so.
const goalLinks = () => (store.get("goals") || []).flatMap(goal => goal.videos || []);
showDrops();
saveToContent(goalLinks(), show);
addEventListener("store", event => {
  if (event.detail !== "goals") return;
  showDrops();
  saveToContent(goalLinks(), show);
  show();
});

// Saved without a picture (by the extension, say), and not a video whose picture follows from its address: ask the server,
// which finds a playlist's first video, a page's hero image and so on.
function fillPictures() {
  const bare = items().filter(item => !item.image && /^https?:\/\//.test(item.url) && !thumbnail(item.url, "").querySelector("img"));
  for (const { url } of bare) {
    pageDetails(url).then(({ title, image }) => {
      if (!image && !title) return;
      store.set("queue", items().map(item => item.url !== url ? item : {
        ...item, image: image || "", title: item.title === url && title ? title : item.title }));
      show();
    });
  }
}
fillPictures();

$("add-url").onsubmit = event => {
  event.preventDefault();
  const input = $("new-url"), error = $("add-error");
  let text = input.value.trim();
  if (!/^[a-z][a-z0-9+.-]*:/i.test(text)) text = `https://${text}`;
  let url;
  try { url = new URL(text); } catch {}
  error.hidden = !!url && /^https?:$/.test(url.protocol);
  if (!error.hidden) { error.textContent = "That doesn't look like a web address."; return; }
  input.value = "";
  if (items().some(item => item.url === url.href)) return;
  saveToContent([url.href], show);
};
