// The alarm popup as a small window, for when the page you are on can't show it
// (the new-tab page, the browser's own pages). Closes once "I heard you" is pressed,
// here or anywhere.
const api = globalThis.browser || globalThis.chrome;

async function draw() {
  const { alarmPopup = null } = await api.storage.local.get("alarmPopup");
  if (!alarmPopup) return window.close();
  document.getElementById("defer").hidden = !alarmPopup.defer;
  document.getElementById("delay").hidden = !alarmPopup.delay;
  document.getElementById("lines").replaceChildren(...alarmPopup.lines.map(text => Object.assign(document.createElement("p"), { textContent: text })));
}

document.getElementById("defer").onclick = () => api.runtime.sendMessage({ type: "defer" });
document.getElementById("delay").onclick = () => api.runtime.sendMessage({ type: "delay-goal" });
document.getElementById("heard").onclick = () => api.runtime.sendMessage({ type: "heard" });
api.storage.onChanged.addListener(changes => { if (changes.alarmPopup) draw(); });
// A newer popup is coming: this window makes way for it.
api.runtime.onMessage.addListener(msg => { if (msg?.type === "close-alarm-windows") window.close(); });
draw();
// The window opens small; it is made at least 60% of the screen's width, and kept in the middle.
const wide = Math.round(screen.availWidth * 0.6);
if (window.outerWidth < wide) {
  window.resizeTo(wide, window.outerHeight);
  window.moveTo(screen.availLeft + Math.round((screen.availWidth - wide) / 2), window.screenY);
}
