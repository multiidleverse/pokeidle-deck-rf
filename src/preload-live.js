// Preload dos players das lives: a página se vê sempre visível (o player da Kick pausa oculto) e todo
// áudio nasce mudo. Nada é exposto à página.
const { webFrame } = require('electron');

if (process.isMainFrame) {
  // Ninguém vê este vídeo: pede a menor qualidade da Twitch (sem isto vinha em 1080p), o que poupa internet e memória.
  // A Kick não tem essa opção no player; lá a qualidade automática fica em 480p.
  try {
    if (location.hostname === 'player.twitch.tv') localStorage.setItem('video-quality', JSON.stringify({ default: '160p30' }));
  } catch { /* página sem armazenamento: fica na qualidade automática */ }
  webFrame.executeJavaScript(`(() => {
    const proto = Document.prototype;
    Object.defineProperty(proto, 'visibilityState', { get: () => 'visible', configurable: true });
    Object.defineProperty(proto, 'hidden', { get: () => false, configurable: true });
    proto.hasFocus = () => true;
    for (const type of ['visibilitychange', 'pagehide', 'blur']) {
      window.addEventListener(type, (e) => { if (e.target === window || e.target === document) e.stopImmediatePropagation(); }, true);
      document.addEventListener(type, (e) => e.stopImmediatePropagation(), true);
    }
    addEventListener('play', (e) => { if (e.target instanceof HTMLMediaElement) e.target.muted = true; }, true);
    if (location.search.includes('deckpause=1')) addEventListener('play', (e) => { if (e.target instanceof HTMLMediaElement) e.target.pause(); }, true);
  })();`);
}
