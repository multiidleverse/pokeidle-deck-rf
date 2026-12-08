// Preload dos players das lives: a página se vê sempre visível (o player da Kick pausa oculto) e todo
// áudio nasce mudo. Nada é exposto à página.
const { webFrame } = require('electron');

if (process.isMainFrame) {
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
