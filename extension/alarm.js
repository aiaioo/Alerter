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
// Has the extension look for "I heard you" on the user's other devices.
setInterval(() => api.runtime.sendMessage({ type: "check-heard" }).catch(() => {}), 3000);
draw();
