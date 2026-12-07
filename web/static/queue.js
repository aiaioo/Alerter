const $ = id => document.getElementById(id);
const post = msg => window.postMessage({ from: "minclutter-page", ...msg }, location.origin);
let loaded = false;
const TRASH = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" ' +
  'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M5 7l1 13h12l1-13M9 7V4h6v3"/></svg>';

function element(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function row({ url, title, added }) {
  const date = new Date(added).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
  const link = element("a", { href: url, textContent: title, target: "_blank", rel: "noopener noreferrer" });
  const details = element("span", { className: "details" }, link,
    element("span", { className: "muted", textContent: `${new URL(url).hostname} · saved ${date}` }));
  const item = element("li", { className: "item" });
  const show = () => {
    const remove = element("button", { type: "button", className: "icon", title: "Remove", ariaLabel: `Remove ${title}`, onclick: () => {
      const cancel = element("button", { type: "button", textContent: "Cancel", onclick: show });
      const confirm = element("button", { type: "button", className: "danger", textContent: "Delete",
        onclick: () => post({ type: "unqueue", url }) });
      item.append(element("span", { className: "confirm", role: "alert" },
        element("span", { textContent: "Delete this from your queue?" }), confirm, cancel));
      remove.disabled = true;
      cancel.focus();
    } });
    remove.innerHTML = TRASH;
    item.replaceChildren(element("div", { className: "row" }, details, remove));
  };
  show();
  return item;
}

window.addEventListener("message", event => {
  const msg = event.data;
  if (event.source !== window || !msg || msg.from !== "minclutter-extension" || !msg.queue) return;
  loaded = true;
  const items = msg.queue.filter(item => /^https?:\/\//.test(item.url)).sort((a, b) => b.added - a.added);
  $("queue").replaceChildren(...items.map(row));
  $("empty").hidden = items.length > 0;
  $("saved").hidden = false;
  $("status").hidden = true;
});

post({ type: "get" });
setTimeout(() => {
  if (!loaded) $("status").textContent = "Extension not found. Install or reload it, then reload this page.";
}, 1500);
