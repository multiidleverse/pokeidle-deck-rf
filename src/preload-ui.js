// Preload da interface do deck (barra, cabeçalhos e painéis).
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('deck', {
  state: () => ipcRenderer.invoke('deck:state'),
  act: (name, ...args) => ipcRenderer.invoke('deck:action', name, ...args),
  rects: (r) => ipcRenderer.send('deck:rects', r),
  menu: (items) => ipcRenderer.invoke('deck:menu', items),
  onState: (fn) => ipcRenderer.on('deck:state', (_e, s) => fn(s)),
});
