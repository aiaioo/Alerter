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

// YouTube thumbnails follow from the address; other pages use the image the
// extension found. Without one, or if it fails to load, show the site's initial.
function thumbnail(url, image) {
  const { hostname, pathname, searchParams } = new URL(url);
  const video = /(^|\.)youtube\.com$/.test(hostname) &&
    (searchParams.get("v") || pathname.match(/^\/shorts\/([^/]+)/)?.[1]);
  const source = video ? `https://i.ytimg.com/vi/${encodeURIComponent(video)}/hqdefault.jpg`
    : /^https:\/\//.test(image || "") ? image : "";
  const letter = element("span", { className: "letter", textContent: hostname.replace(/^www\./, "")[0].toUpperCase() });
  const box = element("a", { className: "thumb", href: url, target: "_blank", rel: "noopener noreferrer", tabIndex: -1 }, letter);
  box.setAttribute("aria-hidden", "true");
  if (source) {
    const picture = element("img", { alt: "", loading: "lazy", referrerPolicy: "no-referrer", src: source });
    picture.onerror = () => picture.replaceWith(letter);
    box.replaceChildren(picture);
  }
  return box;
}

function card({ url, title, added, image, done }) {
  const date = new Date(added).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
  const link = element("a", { className: "name", href: url, textContent: title, target: "_blank", rel: "noopener noreferrer" });
  const meta = element("span", { className: "muted", textContent: `${new URL(url).hostname.replace(/^www\./, "")} · ${date}` });
  const item = element("li", { className: done ? "item done" : "item" });
  const word = /(^|\.)(youtube\.com|youtu\.be|vimeo\.com)$/.test(new URL(url).hostname) ? "watched" : "read";
  if (done) meta.textContent += ` · ✓ ${word[0].toUpperCase()}${word.slice(1)}`;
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
    const mark = element("button", { type: "button", textContent: done ? `Not ${word}` : `Mark ${word}`,
      onclick: () => post({ type: "done", url, done: !done }) });
    item.replaceChildren(thumbnail(url, image), link,
      element("div", { className: "row" }, element("span", { className: "details" }, meta), mark, remove));
  };
  show();
  return item;
}

window.addEventListener("message", event => {
  const msg = event.data;
  if (event.source !== window || !msg || msg.from !== "minclutter-extension" || !msg.queue) return;
  loaded = true;
  const items = msg.queue.filter(item => /^https?:\/\//.test(item.url)).sort((a, b) => b.added - a.added);
  $("queue").replaceChildren(...items.map(card));
  $("empty").hidden = items.length > 0;
  $("saved").hidden = false;
  $("status").hidden = true;
});

post({ type: "get" });
setTimeout(() => {
  if (!loaded) $("status").textContent = "Extension not found. Install or reload it, then reload this page.";
}, 1500);
