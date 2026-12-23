// The player page (/player?v=<YouTube video>): plays the video once and tells the page that
// frames it how it goes (see playPrelude in playback-core.js). The song fades in as it starts, and out before it ends.
// It holds nothing of any user's.
(() => {
  const tell = state => parent.postMessage({ from: "minclutter-player", state }, "*");
  const query = new URLSearchParams(location.search), video = query.get("v") || "";
  // "for" is how many seconds to play, as for a lullaby: the video is played again if it is shorter.
  const wanted = Number(query.get("for")) || 0;
  if (!/^[\w-]{11}$/.test(video)) return tell("error");
  // Seconds each fade takes (less for a very short video), and the longest the framing page lets a song run (PRELUDE.cap
  // in playback-core.js), which it is faded out ahead of.
  const FADE = 10, CAP = 600, opened = Date.now();
  const limit = Math.min(wanted || CAP, CAP - 1), left = () => limit - (Date.now() - opened) / 1000;
  let full = 100, fading; // The volume to fade up to, as the player had it.
  function setLevel(player) {
    const at = player.getCurrentTime(), length = player.getVideoData?.().isLive ? 0 : player.getDuration();
    const fade = length ? Math.min(FADE, length / 4) : FADE;
    const level = Math.max(0, Math.min(1, at / fade, (length ? length - at : Infinity) / fade, left() / fade));
    player.setVolume(Math.round(full * level * level)); // Squared, so that it sounds even.
  }
  // Ends a lullaby when its time is up.
  function stopOnTime(player) {
    if (!wanted || left() > 0) return false;
    player.pauseVideo();
    restore(player);
    tell("ended");
    return true;
  }
  // The player remembers its volume, so it is put back for the next video.
  const restore = player => { clearInterval(fading); player.setVolume(full); };
  window.onYouTubeIframeAPIReady = () => new YT.Player("player", {
    videoId: video,
    playerVars: { autoplay: 1, playsinline: 1, rel: 0 },
    events: {
      onReady: event => {
        const had = event.target.getVolume();
        if (had > 5) full = had; // Lower is what a fade cut short would leave.
        event.target.setVolume(0);
        event.target.playVideo();
      },
      onStateChange: event => {
        if (event.data === YT.PlayerState.PLAYING) {
          clearInterval(fading);
          fading = setInterval(() => { if (!stopOnTime(event.target)) setLevel(event.target); }, 100);
          tell("playing");
        }
        if (event.data === YT.PlayerState.ENDED) {
          // A lullaby shorter than its time starts over, fading in again.
          if (wanted && left() > FADE) {
            event.target.setVolume(0);
            event.target.seekTo(0);
            return event.target.playVideo();
          }
          restore(event.target);
          tell("ended");
        }
      },
      onError: () => tell("error"),
    },
  });
  const api = Object.assign(document.createElement("script"), { src: "https://www.youtube.com/iframe_api", onerror: () => tell("error") });
  document.head.append(api);
})();
