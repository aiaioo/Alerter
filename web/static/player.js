// The player page (/player?v=<YouTube video>): plays the video once and tells the page that
// frames it how it goes (see playPrelude in playback-core.js). It holds nothing of any user's.
(() => {
  const tell = state => parent.postMessage({ from: "minclutter-player", state }, "*");
  const video = new URLSearchParams(location.search).get("v") || "";
  if (!/^[\w-]{11}$/.test(video)) return tell("error");
  window.onYouTubeIframeAPIReady = () => new YT.Player("player", {
    videoId: video,
    playerVars: { autoplay: 1, playsinline: 1, rel: 0 },
    events: {
      onReady: event => event.target.playVideo(),
      onStateChange: event => {
        if (event.data === YT.PlayerState.PLAYING) tell("playing");
        if (event.data === YT.PlayerState.ENDED) tell("ended");
      },
      onError: () => tell("error"),
    },
  });
  const api = Object.assign(document.createElement("script"), { src: "https://www.youtube.com/iframe_api", onerror: () => tell("error") });
  document.head.append(api);
})();
