// Cards for web resources, shared by the Content page and the hover previews on the Goals page.

function element(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

// YouTube thumbnails follow from the address; other pages use the image that was saved with
// them. Without one, or if it fails to load, show the site's initial.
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

// What is known of a link: the title and picture saved in Content if it is there, otherwise what its address says.
function resourceInfo(url) {
  const saved = (store.get("queue") || []).find(item => item.url === url);
  const host = new URL(url).hostname.replace(/^www\./, "");
  const label = typeof resourceLabel === "function" ? resourceLabel(url) : "";
  return { title: saved?.title || label || host, image: saved?.image, host };
}

function resourceCard(url, extra = []) {
  const { title, image, host } = resourceInfo(url);
  return element("li", { className: "item" }, thumbnail(url, image),
    element("a", { className: "name", href: url, textContent: title, target: "_blank", rel: "noopener noreferrer" }),
    element("span", { className: "muted", textContent: host }), ...extra);
}

// Shows the link's card in a popup beside it while the pointer or focus is on it.
let previewNode = null;
function hidePreview() { previewNode?.remove(); previewNode = null; }
function showPreview(anchor, url) {
  hidePreview();
  const card = resourceCard(url);
  card.className = "item preview";
  previewNode = card;
  document.body.append(card);
  const at = anchor.getBoundingClientRect(), box = card.getBoundingClientRect();
  const left = Math.max(8, Math.min(at.left, innerWidth - box.width - 8));
  const below = at.bottom + 6 + box.height <= innerHeight || at.top < box.height + 12;
  card.style.left = `${left}px`;
  card.style.top = `${below ? at.bottom + 6 : at.top - box.height - 6}px`;
}
function attachPreview(anchor, url) {
  anchor.addEventListener("mouseenter", () => showPreview(anchor, url));
  anchor.addEventListener("focus", () => showPreview(anchor, url));
  anchor.addEventListener("mouseleave", hidePreview);
  anchor.addEventListener("blur", hidePreview);
}
