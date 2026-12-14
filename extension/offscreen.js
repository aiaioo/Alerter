// Chrome's service worker can't play sound, so it asks this hidden page to.
let stopPrelude = null;
chrome.runtime.onMessage.addListener(message => {
  // A page of the website to play before an alarm (see playPrelude in playback-core.js).
  if (message?.type === "play-prelude") {
    stopPrelude?.();
    stopPrelude = playPrelude(message.url, () => chrome.runtime.sendMessage({ type: "prelude-over" }));
  }
  if (message?.type === "stop-prelude") stopPrelude?.();
  if (message?.type === "play-alarm") playSound(message.sound, message.text, "", message.style, message.minutes, message.volume);
});
