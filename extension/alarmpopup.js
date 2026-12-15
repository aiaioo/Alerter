// Shows the alarm popup on a web page while an alarm has not been answered. The
// background script keeps it in storage as "alarmPopup" ({ lines, at }); every open
// page draws it, and "I heard you" on any of them removes it, which stops the alarm.
(() => {
  const api = globalThis.browser || globalThis.chrome;
  if (window !== window.top) return;
  const EXPIRES = 600000; // as long as an alarm may repeat (REPEAT.cap in playback-core.js)
  const ASK_EVERY = 3000; // how often the popup checks that its extension is still there; it asks no one else
  let host = null, asking = null;

  const hide = () => { host?.remove(); host = null; clearInterval(asking); asking = null; };

  function show({ lines, defer, delay }) {
    hide();
    host = document.createElement("div");
    // In a shadow tree, so that neither the page's styles nor its scripts touch it.
    const root = host.attachShadow({ mode: "closed" });
    const style = document.createElement("style");
    style.textContent = `
      .back { position: fixed; inset: 0; z-index: 2147483647; display: grid; place-items: center; background: rgba(0, 0, 0, .55); font: 18px system-ui, sans-serif; }
      .box { box-sizing: border-box; width: min(max(26rem, 60vw), calc(100vw - 32px)); padding: 28px; border-radius: 18px; background: #fff; color: #111; text-align: center; box-shadow: 0 12px 48px rgba(0, 0, 0, .5); }
      h1 { margin: 0 0 12px; font-size: 14px; letter-spacing: .08em; text-transform: uppercase; color: #666; }
      p { margin: 8px 0; font-size: 24px; font-weight: 700; line-height: 1.3; }
      button { margin-top: 20px; padding: 14px 34px; border: 4px solid #22c55e; border-radius: 999px; background: #fff; color: #111; font: 700 20px system-ui, sans-serif; cursor: pointer; }
      @keyframes glow { 0%, 100% { box-shadow: 0 0 6px 1px rgba(34, 197, 94, .55); } 50% { box-shadow: 0 0 22px 7px rgba(34, 197, 94, .95); } }
      button:not(.later) { animation: glow 1.6s ease-in-out infinite; }
      button.later { margin-left: 12px; background: #fff; color: #111; border: 2px solid #111; }
      button:focus-visible { outline: 3px solid #111; outline-offset: 3px; }`;
    const box = document.createElement("div");
    box.className = "box";
    box.setAttribute("role", "alertdialog");
    box.setAttribute("aria-label", "Alarm");
    const title = document.createElement("h1");
    title.textContent = "Goal Shepherd";
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = "I heard you";
    button.onclick = () => api.runtime.sendMessage({ type: "heard" }).catch(() => {});
    box.append(title, ...lines.map(text => Object.assign(document.createElement("p"), { textContent: text })), button);
    // Waking up and going to bed can be put off 30 minutes.
    if (defer) {
      const later = document.createElement("button");
      later.type = "button";
      later.className = "later";
      later.textContent = "Defer 30 minutes";
      later.onclick = () => api.runtime.sendMessage({ type: "defer" }).catch(() => {});
      box.append(later);
    }
    // The next goal can be started 30 minutes later, so that the goal under way goes on.
    if (delay) {
      const later = document.createElement("button");
      later.type = "button";
      later.className = "later";
      later.textContent = "Delay next goal 30 minutes";
      later.onclick = () => api.runtime.sendMessage({ type: "delay-goal" }).catch(() => {});
      box.append(later);
    }
    const back = document.createElement("div");
    back.className = "back";
    back.append(box);
    root.append(style, back);
    document.documentElement.append(host);
    button.focus();
    asking = setInterval(() => { if (!api.runtime?.id) hide(); }, ASK_EVERY);
  }

  async function sync() {
    if (!api.runtime?.id) return; // orphaned by an extension reload
    const { alarmPopup = null } = await api.storage.local.get("alarmPopup");
    if (alarmPopup && Date.now() - alarmPopup.at < EXPIRES) show(alarmPopup);
    else hide();
  }

  api.storage.onChanged.addListener(changes => { if (changes.alarmPopup) sync(); });
  sync();
})();
