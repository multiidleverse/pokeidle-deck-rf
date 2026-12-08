// Preload das páginas do jogo (uma por conta). Expõe uma ponte mínima e injeta game/inject.js no mundo
// principal antes dos scripts do jogo. A conta é identificada no processo principal pelo webContents.
const { contextBridge, ipcRenderer, webFrame } = require('electron');

if (process.isMainFrame) {
  const boot = ipcRenderer.sendSync('game:boot');
  if (boot && boot.source) {
    contextBridge.exposeInMainWorld('__deckBridge', {
      report: (r) => ipcRenderer.send('game:report', r),
      click: (c) => ipcRenderer.send('game:click', c),
      key: (k) => ipcRenderer.send('game:key', String(k)),
      event: (e) => ipcRenderer.send('game:event', e),
    });
    webFrame.executeJavaScript(`(${boot.source})(window.__deckBridge, ${JSON.stringify(boot.config)}, ${boot.premium || 'null'});`);
  }
}
