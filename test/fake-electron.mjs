// Um Electron de mentira, só o bastante para rodar o src/main.js de verdade dentro do Node: cada conta é uma
// "página" (vm) com o game/inject.js de verdade, ligada ao jogo falso por um WebSocket de verdade.
// Serve para testar sem abrir um segundo Electron ao lado do deck em uso. Não substitui o autoteste: aqui não
// há janela, DOM nem sessão do Chromium.
import { createRequire } from 'node:module';
import { EventEmitter } from 'node:events';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const Module = require('module');

export function install({ dataDir, gameUrl }) {
  const origin = new URL(gameUrl).origin;
  const ipc = new EventEmitter();
  const handlers = new Map();
  const partitions = new Map();
  const views = [];
  const notes = [];
  const dialog = { savePath: null, openPath: null };
  const timers = [];
  const log = { external: [], fetched: [] };

  // Nada sai da máquina: só o jogo falso responde.
  const localFetch = (url, opts) => {
    log.fetched.push(String(url));
    if (!String(url).startsWith(origin)) return Promise.reject(new Error('fetch externo bloqueado no teste'));
    return fetch(url, opts);
  };

  function partition(name) {
    if (partitions.has(name)) return partitions.get(name);
    const jar = [];
    const storage = new Map(); // localStorage da origem do jogo
    const match = (c, q) => (!q.name || c.name === q.name) && (!q.domain || c.domain.replace(/^\./, '').endsWith(q.domain));
    const ses = {
      storage,
      jar,
      cookies: {
        get: async (q = {}) => jar.filter((c) => match(c, q)).map((c) => ({ ...c })),
        set: async (c) => {
          const i = jar.findIndex((x) => x.name === c.name && x.domain === c.domain);
          if (i >= 0) jar.splice(i, 1);
          jar.push({ ...c });
        },
        remove: async () => {},
        flushStore: async () => {},
        on() {},
      },
      getUserAgent: () => 'Teste Electron/1',
      setUserAgent() {},
      setPermissionRequestHandler() {},
      setPermissionCheckHandler() {},
      webRequest: { onBeforeRequest() {}, onBeforeSendHeaders() {}, onHeadersReceived() {} },
      clearStorageData: async () => { jar.length = 0; storage.clear(); },
      fetch: localFetch,
    };
    partitions.set(name, ses);
    return ses;
  }

  let nextWc = 0;
  class WebContents extends EventEmitter {
    constructor(prefs = {}) {
      super();
      this.id = ++nextWc;
      this.prefs = prefs;
      this.url = '';
      this.page = null;
      this.sent = [];
      this.muted = false;
      this.zoom = 1;
    }
    getURL() { return this.url; }
    setUserAgent() {}
    setAudioMuted(v) { this.muted = v; }
    setZoomFactor(v) { this.zoom = v; }
    setFrameRate() {}
    setWindowOpenHandler() {}
    openDevTools() {}
    isDestroyed() { return !!this.dead; }
    send(channel, value) { this.sent.push([channel, value]); if (this.sent.length > 5) this.sent.shift(); }
    loadFile() { return Promise.resolve(); }
    close() { this.dead = true; this.unload(); }
    destroy() { this.close(); }
    reload() { return this.loadURL(this.url); }
    unload() {
      if (!this.page) return;
      for (const t of this.page.timers) clearInterval(t);
      for (const s of this.page.sockets) { try { s.close(); } catch { /* já fechado */ } }
      this.page = null;
    }
    loadURL(url) {
      this.unload();
      this.url = String(url);
      if (this.prefs.preload && /preload-game/.test(this.prefs.preload)) this.runGamePage();
      return new Promise((resolve) => setImmediate(() => { this.emit('did-finish-load'); resolve(); }));
    }
    runGamePage() {
      const self = this;
      const storage = partition(this.prefs.partition).storage;
      const page = { timers: [], sockets: [] };
      const location = new URL(this.url);
      const element = { classList: { contains: () => true, add() {}, remove() {} }, click() {} };
      const sandbox = {
        URL, console, Math, Date, JSON, Promise, Proxy, Reflect, Map, Set, WeakMap, Object, Array, Number, String, RegExp,
        location,
        localStorage: { getItem: (k) => (storage.has(k) ? storage.get(k) : null), setItem: (k, v) => storage.set(k, String(v)), removeItem: (k) => storage.delete(k) },
        fetch: (u, o) => localFetch(new URL(u, location).href, o),
        setTimeout,
        setInterval: (fn, ms) => { const t = setInterval(fn, ms); page.timers.push(t); return t; },
        addEventListener() {},
        matchMedia: () => ({ matches: false }),
        document: {
          styleSheets: [], addEventListener() {}, documentElement: { classList: { contains: () => false } },
          // #portal e #login escondidos = não está na tela de login (storage 'fake-login' mostra a tela)
          querySelector: (s) => (s === '#portal' || s === '#login' ? (storage.get('fake-login') ? { classList: { contains: () => false } } : element) : null),
          querySelectorAll: () => [],
        },
        WebSocket: class extends WebSocket { constructor(...a) { super(...a); page.sockets.push(this); } },
      };
      sandbox.window = sandbox;
      sandbox.top = sandbox;
      vm.createContext(sandbox);
      this.page = Object.assign(page, { sandbox });
      // o que o preload-game.js faz
      const event = { sender: self };
      ipc.emit('game:boot', event);
      const boot = event.returnValue;
      if (!boot) return;
      sandbox.__deckTestImport = async () => ({ analisarHunt: (h) => ({ xpPokemonH: h.nivel * 1000, xpTreinadorH: h.nivel * 1000, goldH: h.nivel * 100, killsH: 1000 }) });
      sandbox.__bridge = Object.fromEntries(['report', 'click', 'key', 'event'].map((k) => [k, (v) => {
        if (self.page !== page) return;
        ipc.emit(`game:${k}`, { sender: self }, v === undefined ? v : JSON.parse(JSON.stringify(v)));
      }]));
      vm.runInContext(`(${boot.source})(__bridge, ${JSON.stringify(boot.config)}, ${boot.premium || 'null'});`, sandbox);
      vm.runInContext(`new WebSocket('ws://' + location.host + '/ws')`, sandbox);
    }
    async executeJavaScript(code) {
      if (!this.page) return null;
      const value = await vm.runInContext(code, this.page.sandbox);
      return value === undefined ? value : JSON.parse(JSON.stringify(value));
    }
  }

  class WebContentsView {
    constructor({ webPreferences } = {}) { this.webContents = new WebContents(webPreferences); views.push(this); }
    setBackgroundColor() {}
    setBounds() {}
    setVisible() {}
  }
  class Win extends EventEmitter {
    constructor(opts = {}) {
      super();
      this.webContents = new WebContents(opts.webPreferences);
      this.contentView = { children: [], addChildView: (v) => this.contentView.children.push(v), removeChildView: (v) => { this.contentView.children = this.contentView.children.filter((x) => x !== v); } };
    }
    getContentBounds() { return { width: 1400, height: 800 }; }
    isVisible() { return true; }
    isMinimized() { return false; }
    isDestroyed() { return !!this.dead; }
    isFullScreen() { return false; }
    setFullScreen() {}
    show() {}
    hide() {}
    focus() {}
    restore() {}
    close() { this.destroy(); }
    destroy() { this.dead = true; this.webContents.close(); }
  }

  const paths = { userData: dataDir, documents: dataDir };
  const app = Object.assign(new EventEmitter(), {
    isPackaged: false,
    userAgentFallback: 'Teste Electron/1',
    setPath: (k, v) => { paths[k] = v; },
    getPath: (k) => paths[k],
    getVersion: () => '0.0.0',
    getAppMetrics: () => [],
    requestSingleInstanceLock: () => true,
    setAppUserModelId() {},
    setLoginItemSettings() {},
    whenReady: () => new Promise((resolve) => setImmediate(resolve)),
    quit() {},
    exit() {},
  });

  const electron = {
    app,
    BaseWindow: Win,
    BrowserWindow: Win,
    WebContentsView,
    ipcMain: { on: (c, fn) => ipc.on(c, fn), handle: (c, fn) => handlers.set(c, fn) },
    session: { fromPartition: partition, get defaultSession() { return partition('padrao'); } },
    shell: { openExternal: async (u) => log.external.push(u) },
    Menu: { setApplicationMenu() {}, buildFromTemplate: () => ({}) },
    Notification: class extends EventEmitter {
      static isSupported() { return true; }
      constructor(o) { super(); notes.push(o); }
      show() {}
    },
    Tray: class extends EventEmitter { setToolTip() {} popUpContextMenu() {} },
    nativeImage: { createFromPath: () => ({}) },
    dialog: {
      showSaveDialog: async () => (dialog.savePath ? { filePath: dialog.savePath } : { canceled: true }),
      showOpenDialog: async () => (dialog.openPath ? { filePaths: [dialog.openPath] } : { canceled: true, filePaths: [] }),
    },
    net: { fetch: localFetch },
  };

  const load = Module._load;
  Module._load = function (name, ...rest) {
    return name === 'electron' ? electron : load.call(this, name, ...rest);
  };
  const realInterval = globalThis.setInterval;
  globalThis.setInterval = (fn, ms) => { const t = realInterval(fn, ms); timers.push(t); return t; };

  const ui = () => views[0].webContents; // a interface é a primeira view criada
  return {
    electron, ipc, dialog, notes, log, partition,
    act: (name, ...args) => handlers.get('deck:action')({ sender: ui() }, name, ...args),
    state: () => handlers.get('deck:state')({ sender: ui() }),
    view: (id) => views.map((v) => v.webContents).find((wc) => !wc.dead && wc.prefs.partition === `persist:acc-${id}`),
    stop() {
      for (const t of timers) clearInterval(t);
      for (const v of views) v.webContents.unload();
      globalThis.setInterval = realInterval;
      Module._load = load;
    },
  };
}
