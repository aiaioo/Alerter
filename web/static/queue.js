const $ = id => document.getElementById(id);
const TRASH = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" ' +
  'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M5 7l1 13h12l1-13M9 7V4h6v3"/></svg>';

// The saved pages live in the account, so this page needs nothing from the extension.
const items = () => store.get("queue") || [];
const save = list => { store.set("queue", list); show(); };

function card({ url, title, added, image, done }) {
  const date = new Date(added).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
  const link = element("a", { className: "name", href: url, textContent: title, target: "_blank", rel: "noopener noreferrer" });
  const meta = element("span", { className: "muted", textContent: `${new URL(url).hostname.replace(/^www\./, "")} · ${date}` });
  const item = element("li", { className: done ? "item done" : "item" });
  const word = /(^|\.)(youtube\.com|youtu\.be|vimeo\.com)$/.test(new URL(url).hostname) ? "watched" : "read";
  if (done) meta.textContent += ` · ✓\u00a0${word[0].toUpperCase()}${word.slice(1)}`;
  const show = () => {
    const remove = element("button", { type: "button", className: "icon", title: "Remove", ariaLabel: `Remove ${title}`, onclick: () => {
      const cancel = element("button", { type: "button", textContent: "Cancel", onclick: show });
      const confirm = element("button", { type: "button", className: "danger", textContent: "Delete",
        onclick: () => save(items().filter(i => i.url !== url)) });
      item.append(element("span", { className: "confirm", role: "alert" },
        element("span", { textContent: "Delete this from your queue?" }), confirm, cancel));
      remove.disabled = true;
      cancel.focus();
    } });
    remove.innerHTML = TRASH;
    item.replaceChildren(thumbnail(url, image), link,
      element("div", { className: "row" }, element("span", { className: "details" }, meta), remove));
  };
  show();
  return item;
}

// Resources attached to goals, from the account, so they show whether or not the extension answers.
function showGoalResources() {
  const items = [];
  for (const goal of store.get("goals") || []) {
    for (const url of goal.videos || []) {
      if (!/^https?:\/\//.test(url)) continue;
      try { items.push(resourceCard(url, [element("a", { className: "muted", href: `/goals/#${goal.id}`, textContent: `Goal: ${goal.name}` })])); } catch {}
    }
  }
  $("goal-resources").replaceChildren(...items);
  $("from-goals").hidden = !items.length;
}
showGoalResources();
addEventListener("store", event => { if (event.detail === "goals") showGoalResources(); });

function show() {
  const list = items().filter(item => /^https?:\/\//.test(item.url)).sort((a, b) => b.added - a.added);
  $("queue").replaceChildren(...list.map(card));
  $("empty").hidden = list.length > 0;
}
show();
addEventListener("store", event => { if (event.detail === "queue") show(); });

// Fills in a new page's title and picture, which the server finds.
async function fill(url) {
  const { title, image } = await pageDetails(url);
  save(items().map(item => item.url !== url ? item : {
    ...item, image: image || "", title: item.title === url && title ? title : item.title }));
}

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
  save([{ url: url.href, title: url.href, added: Date.now() }, ...items()]);
  fill(url.href);
};
