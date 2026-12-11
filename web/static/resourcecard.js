// Cards for web resources, shared by the Content page and the hover previews on the Goals page.

function element(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

// YouTube thumbnails follow from the address; other pages use the image that was saved with
// them. Without one, or if it fails to load, show the site's initial.
function thumbnail(url, image, title = "") {
  const { hostname, pathname, searchParams } = new URL(url);
  const video = /(^|\.)youtube\.com$/.test(hostname) &&
    (searchParams.get("v") || pathname.match(/^\/shorts\/([^/]+)/)?.[1]);
  const source = video ? `https://i.ytimg.com/vi/${encodeURIComponent(video)}/hqdefault.jpg`
    : /^(https:\/\/|\/api\/preview-image\?)/.test(image || "") ? image : "";
  // With no picture, the page's title is drawn as the picture; with no title either, the site's initial.
  const named = title && title !== url;
  const letter = named ? element("span", { className: "title-art", textContent: title })
    : element("span", { className: "letter", textContent: hostname.replace(/^www\./, "")[0].toUpperCase() });
  const box = element("a", { className: "thumb", href: url, target: "_blank", rel: "noopener noreferrer", tabIndex: -1 }, letter);
  box.setAttribute("aria-hidden", "true");
  if (source) {
    // A PDF's first page is tall: show its top, the title, not the middle.
    const picture = element("img", { alt: "", className: source.startsWith("/api/") ? "page-top" : "", loading: "lazy", referrerPolicy: "no-referrer", src: source });
    picture.onerror = () => picture.replaceWith(letter);
    box.replaceChildren(picture);
  }
  return box;
}

// Sites that refuse to tell a server about their pages, so their cards are named from the address.
function knownSite(url) {
  const { hostname, pathname } = new URL(url);
  const host = hostname.replace(/^www\./, "");
  const words = text => decodeURIComponent(text).replace(/[-_]+/g, " ").trim();
  if (/(^|\.)leetcode\.(com|cn)$/.test(host)) {
    const problem = pathname.match(/^\/problems\/([^/]+)/)?.[1];
    const list = pathname.match(/^\/(?:studyplan|problem-list|explore)\/([^/]+)/)?.[1];
    return problem ? `LeetCode: ${words(problem)}` : list ? `LeetCode: ${words(list)}` : "LeetCode";
  }
  if (/(^|\.)linkedin\.com$/.test(host)) {
    if (/^\/(comm\/)?in\//.test(pathname)) return "LinkedIn profile";
    if (/^\/(comm\/)?company\//.test(pathname)) return "LinkedIn company page";
    if (/^\/learning\//.test(pathname)) return "LinkedIn Learning";
    return "LinkedIn";
  }
  return "";
}

// What is known of a link: the title and picture saved in Content if it is there, otherwise what its address says.
function resourceInfo(url) {
  const saved = (store.get("queue") || []).find(item => item.url === url);
  const host = new URL(url).hostname.replace(/^www\./, "");
  const label = knownSite(url) || (typeof resourceLabel === "function" ? resourceLabel(url) : "");
  return { title: saved?.title || label || host, titled: Boolean(saved?.title), image: saved?.image, host };
}

// A page's hero image and title, found by the server (the browser can't read other sites' pages). Asked once for each address.
const found = new Map();
function pageDetails(url) {
  if (!found.has(url)) {
    found.set(url, fetch(`/api/preview?url=${encodeURIComponent(url)}`, { credentials: "same-origin" })
      .then(reply => (reply.ok ? reply.json() : {})).catch(() => ({})));
  }
  return found.get(url);
}

// Until the page's title is found, a whole website is named by its host rather than by its address.
function siteTitle(url) {
  try {
    const { hostname, pathname, search } = new URL(url);
    return pathname === "/" && !search && !/(^|\.)(youtube\.com|youtu\.be)$/.test(hostname) ? hostname.replace(/^www\./, "") : "";
  } catch { return ""; }
}

// Every web resource of a goal is also Content: saves the addresses that aren't yet, then fills in
// each one's title and picture. "after" is called whenever the saved list has changed.
function saveToContent(urls, after = () => {}) {
  const have = new Set((store.get("queue") || []).map(item => item.url));
  const fresh = [...new Set(urls)].filter(url => /^https?:\/\//.test(url) && !have.has(url));
  if (!fresh.length) return;
  // image: "" says a picture isn't wanted from the extension, which would otherwise look for one itself (and find none for
  // a PDF or a YouTube playlist) and then, when it syncs, replace the picture found here.
  const now = Date.now();
  store.set("queue", [...fresh.map(url => ({ url, title: siteTitle(url) || url, added: now, image: "" })), ...(store.get("queue") || [])]);
  after();
  for (const url of fresh) {
    pageDetails(url).then(({ title, image }) => {
      store.set("queue", (store.get("queue") || []).map(item => item.url !== url ? item : {
        ...item, image: image || "", title: (item.title === url || item.title === siteTitle(url)) && title && !/^(https?:\/\/|www\.)\S+$/i.test(title) ? title : item.title }));
      after();
    });
  }
}

function resourceCard(url, extra = []) {
  const { title, titled, image, host } = resourceInfo(url);
  const picture = thumbnail(url, image, titled ? title : "");
  const name = element("a", { className: "name", href: url, textContent: title, target: "_blank", rel: "noopener noreferrer" });
  const card = element("li", { className: "item" }, picture, name, element("span", { className: "muted", textContent: host }), ...extra);
  // Nothing saved for it: ask for the page's own title, and its image unless a YouTube link's thumbnail already shows.
  const needImage = !picture.querySelector("img");
  if (needImage || !titled) {
    pageDetails(url).then(details => {
      if (!card.isConnected) return;
      if (!titled && details.title) name.textContent = details.title;
      if (needImage && details.image) {
        const better = thumbnail(url, details.image);
        if (better.querySelector("img")) picture.replaceWith(better);
      } else if (needImage && !titled && details.title) {
        picture.replaceWith(thumbnail(url, "", details.title));
      }
    });
  }
  return card;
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
