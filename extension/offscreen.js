// Chrome's service worker can't play sound, so it asks this hidden page to.
chrome.runtime.onMessage.addListener(message => {
  if (message?.type === "play-alarm") playSound(message.sound, message.text, "", message.style, message.minutes, message.volume);
});
