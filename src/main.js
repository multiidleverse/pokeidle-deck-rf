// Processo principal: a janela, as contas (uma WebContentsView por conta, cada uma com a própria
// partição persistente), o layout, o eco e a ponte com a interface.
const { app, BaseWindow, WebContentsView, ipcMain, session, shell, Menu, Notification, Tray, nativeImage, dialog, net } = require('electron');
const fs = require('fs');
const path = require('path');
const { Config } = require('./config');
const bonus = require('./bonus');
const webhook = require('./webhook');
const backup = require('./backup');
const huntsLib = require('./hunts');

const SELFTEST = process.argv.find((a) => a.startsWith('--selftest'));
if (process.env.DECK_DATA_DIR) app.setPath('userData', path.resolve(process.env.DECK_DATA_DIR));
if (!SELFTEST && !app.requestSingleInstanceLock()) app.exit(0);
const HIDDEN = process.argv.includes('--hidden'); // aberto pelo Windows ao ligar: começa na bandeja

const iconCache = new Map(); // looktype → data URL (veio da página do jogo)
let iconDirty = false;
let iconFile = null;
// Os ícones ficam gravados no PC: na próxima abertura do deck já estão prontos, sem esperar a página do jogo desenhar de novo.
function loadIcons() {
  try {
    const o = JSON.parse(fs.readFileSync(iconFile, 'utf8'));
    for (const [k, url] of Object.entries(o)) if (/^[0-9]{1,9}$/.test(k) && typeof url === 'string' && url.startsWith('data:image/png;base64,') && url.length < 20000) iconCache.set(k, url);
  } catch { /* primeira vez ou arquivo ruim: começa vazio */ }
}
function saveIcons() {
  if (!iconDirty || !iconFile) return;
  iconDirty = false;
  try { fs.writeFileSync(iconFile + '.tmp', JSON.stringify(Object.fromEntries(iconCache))); fs.renameSync(iconFile + '.tmp', iconFile); } catch { iconDirty = true; }
}
const GAME_URL = process.env.DECK_GAME_URL || 'https://pokeidle.io/app';
const TOOLBAR = 44;
const INJECT_SOURCE = fs.readFileSync(path.join(__dirname, '..', 'game', 'inject.js'), 'utf8')
  .replace(/^\s*\/\/.*$/gm, '').trim().replace(/;\s*$/, '');

let config;
let win = null;
let uiView = null;
const views = new Map(); // id → { view, report, started, lastReport }
let panelOpen = false;
let lastRects = {};
let lives = null;
let watch = null;
let hunts = null;
let premium = null; // MultiIdleVerse Premium (src/premium.js)
let tray = null;
let updater = null; // download da versão nova (src/updater.js); null quando rodando do código
let quitting = false;
const clickLog = []; // só no diagnóstico
const notifyLog = []; // avisos mostrados (o autoteste confere aqui)
const shownNotes = new Set();
const ICON = path.join(__dirname, '..', 'ui', 'icon.png');

const partitionOf = (id) => `persist:acc-${id}`;
const accountOf = (wc) => { for (const [id, v] of views) if (v.view.webContents === wc) return id; return null; };
const cleanUA = (ua) => ua.replace(/\sElectron\/\S+/, '').replace(/\s(PokeIdleDeckRF|pokeidle-deck-rf)\/\S+/i, '');

const prepared = new Set();
function prepareSession(id) {
  const ses = session.fromPartition(partitionOf(id));
  if (prepared.has(id)) return ses;
  prepared.add(id);
  ses.setUserAgent(cleanUA(ses.getUserAgent()));
  ses.setPermissionRequestHandler((wc, perm, cb) => cb(['fullscreen', 'clipboard-sanitized-write', 'notifications'].includes(perm)));
  ses.setPermissionCheckHandler((wc, perm) => perm !== 'media'); // sem câmera/microfone: nada no jogo ou nos players precisa, e o serviço de captura ocupava memória
  if (lives) lives.prepareSession(ses);
  return ses;
}

// ───────────────────────── memória ─────────────────────────
function deckMemoryMB() {
  try { return Math.round(app.getAppMetrics().reduce((sum, m) => sum + (m.memory.privateBytes || 0), 0) / 1024); } catch { return 0; }
}
const memoryGuard = require('./memguard').create({
  memoryMB: deckMemoryMB,
  freeMB: () => Math.round(require('os').freemem() / 1048576),
  limit: Number(process.env.DECK_MEM_MB) || undefined,
  recycle: () => (lives ? lives.recycle(true) : 0),
  warn: (mb, n, why) => watch.alert('memory', null, 'Memória do deck alta', n
    ? `O deck usava ${(mb / 1024).toFixed(1)} GB (${why}); reabri ${n} player${n > 1 ? 's' : ''} de live para liberar.`
    : `O deck usa ${(mb / 1024).toFixed(1)} GB e não há lives para reabrir. Feche e abra o deck para liberar.`),
});

// ───────────────────────── contas ─────────────────────────
function createView(acc) {
  if (views.has(acc.id)) return views.get(acc.id);
  prepareSession(acc.id);
  const view = new WebContentsView({
    webPreferences: {
      partition: partitionOf(acc.id),
      preload: path.join(__dirname, 'preload-game.js'),
      contextIsolation: true,
      sandbox: true,
      backgroundThrottling: false,
    },
  });
  view.setBackgroundColor('#14161b');
  const entry = { view, report: null, started: Date.now(), lastReport: 0 };
  views.set(acc.id, entry);
  const wc = view.webContents;
  wc.setAudioMuted(!!acc.muted);
  wc.setWindowOpenHandler(({ url }) => {
    // Login social e vínculo da Twitch/Kick abrem numa janela da mesma conta; o resto vai para o navegador.
    if (/^https:\/\/(accounts\.google\.com|discord\.com|pokeidle\.io|[a-z0-9-]+\.pokeidle\.io|(id|www|passport)\.twitch\.tv|(id\.)?kick\.com)\//.test(url)) {
      return { action: 'allow', overrideBrowserWindowOptions: { width: 520, height: 720, autoHideMenuBar: true,
        webPreferences: { partition: partitionOf(acc.id), sandbox: true, contextIsolation: true } } };
    }
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  wc.on('did-finish-load', () => { entry.light = null; applyZoom(acc.id); applyPageSettings(acc.id); applyLight(); });
  wc.on('render-process-gone', () => setTimeout(() => { if (views.has(acc.id)) wc.reload(); }, 3000));
  wc.setZoomFactor(zoomOf(acc));
  wc.loadURL(GAME_URL);
  win.contentView.addChildView(view);
  view.setVisible(false);
  return entry;
}

function destroyView(id) {
  const v = views.get(id);
  if (!v) return;
  views.delete(id);
  try { win.contentView.removeChildView(v.view); } catch { /* janela fechando */ }
  v.view.webContents.close();
}

function applyPageSettings(id) {
  const v = views.get(id);
  if (!v) return;
  const c = config.data;
  const js = `window.__deckGame && (__deckGame.configure(${JSON.stringify(config.restock(id))}), __deckGame.setMotion(${!!c.reduceMotion}), ${c.ultra ? '__deckGame.setUltra(true)' : 'true'})`;
  v.view.webContents.executeJavaScript(js).catch(() => {});
}

function syncViews() {
  const enabled = config.data.accounts.filter((a) => a.enabled);
  for (const id of [...views.keys()]) if (!enabled.find((a) => a.id === id)) destroyView(id);
  for (const a of enabled) createView(a);
  layoutViews();
  if (lives) lives.sync();
  pushState();
}

// Zoom da conta: o layout Auto (grade) tem o próprio zoom, 70% de fábrica; os outros layouts e a conta ampliada usam o normal.
const AUTO_ZOOM = 0.7;
const autoGrid = () => config.data.layout === 'auto' && !config.data.focus;
const zoomOf = (a) => (autoGrid() ? a.zoomAuto || AUTO_ZOOM : a.zoom || 1);
function applyZoom(id) {
  const v = views.get(id);
  const a = v && find(id);
  if (a) v.view.webContents.setZoomFactor(zoomOf(a));
}

function layoutViews() {
  for (const [id, v] of views) {
    applyZoom(id);
    const r = lastRects[id];
    if (!r || panelOpen || r.w < 10 || r.h < 10) { v.view.setVisible(false); continue; }
    v.view.setBounds({ x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.w), height: Math.round(r.h) });
    v.view.setVisible(true);
  }
  applyLight();
}

// Modo leve: conta fora da tela (aba escondida, outra ampliada, janela na bandeja ou minimizada) pausa as
// animações. Painel aberto não conta: é rápido e você volta logo.
function applyLight() {
  const away = !win || !win.isVisible() || win.isMinimized();
  for (const [id, v] of views) {
    const r = lastRects[id];
    const off = !!config.data.light && (away || !r || r.w < 10 || r.h < 10);
    if (v.light === off) continue;
    v.light = off;
    v.view.webContents.executeJavaScript(`window.__deckGame && __deckGame.setLight(${off})`).catch(() => { v.light = null; });
  }
}

// ───────────────────────── estado para a interface ─────────────────────────
function state() {
  const c = config.data;
  return {
    accounts: c.accounts.map((a) => {
      const v = views.get(a.id);
      const r = v && v.report;
      const fresh = v && Date.now() - v.lastReport < 5000;
      return {
        ...a,
        zoomNow: zoomOf(a),
        running: !!v,
        nick: r && r.nick,
        gold: fresh && r ? r.gold : null,
        connected: !!(fresh && r && r.connected),
        login: !!(fresh && r && r.login),
        playing: v ? Date.now() - v.started : 0,
        restock: { on: !!config.restock(a.id).on, last: r && r.restock && r.restock.log ? r.restock.log.slice(-1)[0] || null : null,
          paused: !!(r && r.restock && r.restock.paused) },
        lives: lives ? lives.summary(a.id) : null,
        bonus: fresh && r && r.connected ? bonus.summary(r.bonus, Date.now()) : null,
        stats: watch ? watch.brief(a.id) : null,
      };
    }),
    removed: c.removed,
    layout: c.layout,
    focus: c.focus,
    ultra: c.ultra,
    reduceMotion: c.reduceMotion,
    echo: c.echo,
    livesOn: c.lives.on,
    alerts: c.alerts,
    reconnect: c.reconnect,
    webhook: { on: !!c.webhook, error: webhookError },
    tray: { closeToTray: c.tray.closeToTray, startWithWindows: c.tray.startWithWindows, packaged: app.isPackaged },
    idle: c.idle,
    light: c.light,
    update: update && update.version && updater ? { ...update, ...updater.status() } : update,
    version: app.getVersion(),
    premium: premium ? premium.state() : null,
  };
}
// Liga ou desliga o módulo premium nas páginas já abertas (as novas recebem no boot).
function pushPremium(src) {
  const js = src ? `window.__deckGame && __deckGame.loadPremium(${src})` : 'window.__deckGame && __deckGame.unloadPremium()';
  for (const [, v] of views) v.view.webContents.executeJavaScript(js).catch(() => {});
}
function pushState() {
  if (uiView && !uiView.webContents.isDestroyed()) uiView.webContents.send('deck:state', state());
}

// ───────────────────────── ações da interface ─────────────────────────
const actions = {
  add(name) {
    if (config.data.accounts.length >= 4) return 'máximo de 4 contas';
    const a = config.newAccount(name);
    config.data.focus = null;
    syncViews();
    return a.id;
  },
  rename(id, name) { const a = find(id); if (a && name) { a.name = String(name).slice(0, 40); config.save(); } },
  remove(id) {
    const i = config.data.accounts.findIndex((a) => a.id === id);
    if (i < 0) return;
    const [a] = config.data.accounts.splice(i, 1);
    config.data.removed.push({ ...a, removedAt: Date.now() });
    if (config.data.focus === id) config.data.focus = null;
    config.save();
    syncViews();
  },
  restore(id) {
    if (config.data.accounts.length >= 4) return 'máximo de 4 contas';
    const i = config.data.removed.findIndex((a) => a.id === id);
    if (i < 0) return;
    const [a] = config.data.removed.splice(i, 1);
    delete a.removedAt;
    config.data.accounts.push(a);
    config.save();
    syncViews();
  },
  async forget(id) {
    const i = config.data.removed.findIndex((a) => a.id === id);
    if (i < 0) return;
    config.data.removed.splice(i, 1);
    delete config.data.restock[id];
    config.save();
    await session.fromPartition(partitionOf(id)).clearStorageData();
    pushState();
  },
  move(id, delta) {
    const list = config.data.accounts;
    const i = list.findIndex((a) => a.id === id);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    config.save();
    pushState();
  },
  toggleEnabled(id) { const a = find(id); if (a) { a.enabled = !a.enabled; config.save(); syncViews(); } },
  toggleMute(id) {
    const a = find(id);
    if (!a) return;
    a.muted = !a.muted;
    config.save();
    const v = views.get(id);
    if (v) v.view.webContents.setAudioMuted(a.muted);
    pushState();
  },
  zoom(id, delta) {
    const a = find(id);
    if (!a) return;
    const key = autoGrid() ? 'zoomAuto' : 'zoom';
    a[key] = delta === 0 ? (autoGrid() ? AUTO_ZOOM : 1) : Math.min(2, Math.max(0.5, Math.round((zoomOf(a) + delta) * 10) / 10));
    config.save();
    applyZoom(id);
    pushState();
  },
  reload(id) { const v = views.get(id); if (v) { v.started = Date.now(); v.view.webContents.reload(); } },
  devtools(id) { const v = views.get(id); if (v) v.view.webContents.openDevTools({ mode: 'detach' }); },
  focus(id) { config.data.focus = config.data.focus === id ? null : id; config.save(); for (const k of views.keys()) applyZoom(k); pushState(); },
  layout(mode) { if (['auto', 'cols', 'rows', 'tabs'].includes(mode)) { config.data.layout = mode; config.save(); for (const k of views.keys()) applyZoom(k); pushState(); } },
  setUltra(on) {
    config.data.ultra = !!on;
    config.save();
    for (const [, v] of views) v.view.webContents.executeJavaScript(`window.__deckGame && __deckGame.setUltra(${!!on})`).catch(() => {});
    pushState();
  },
  setMotion(on) {
    config.data.reduceMotion = !!on;
    config.save();
    for (const [, v] of views) v.view.webContents.executeJavaScript(`window.__deckGame && __deckGame.setMotion(${!!on})`).catch(() => {});
    pushState();
  },
  setEcho(on) { config.data.echo = !!on; config.save(); pushState(); },
  restockGet(id) {
    const v = views.get(id);
    return { config: config.restock(id), summary: v && v.report ? v.report.restock : null };
  },
  restockSet(id, c) {
    if (!find(id) || !c || typeof c !== 'object') return;
    config.data.restock[id] = sanitizeRestock(c);
    config.save();
    applyPageSettings(id);
    pushState();
  },
  panel(open) { panelOpen = !!open; layoutViews(); },
  // Importa o login feito no navegador normal (ex.: Google, que recusa navegador embutido): o jogo guarda a
  // sessão no localStorage ('sessao' com o token, e 'id-dispositivo'). O texto colado nunca é gravado em log.
  async importSession(id, text) {
    const v = views.get(id);
    if (!v) return { error: 'ligue a conta antes' };
    let data;
    try { data = JSON.parse(String(text || '').trim()); } catch { return { error: 'o texto colado não é o que o comando copia' }; }
    let sessao;
    try { sessao = JSON.parse(data && data.sessao); } catch { sessao = null; }
    if (!sessao || typeof sessao.token !== 'string' || sessao.token.length < 8 || sessao.token.length > 4096) {
      return { error: 'não veio a sessão: confira se você está logado no pokeidle.io nesse navegador' };
    }
    const device = data.dispositivo && /^[a-zA-Z0-9-]{8,64}$/.test(data.dispositivo) ? data.dispositivo : null;
    const wc = v.view.webContents;
    const origin = new URL(GAME_URL).origin;
    if (!wc.getURL().startsWith(origin)) {
      await new Promise((res) => { wc.once('did-finish-load', res); wc.loadURL(GAME_URL); setTimeout(res, 20000); });
    }
    await wc.executeJavaScript(`localStorage.setItem('sessao', ${JSON.stringify(data.sessao)});${device ? ` localStorage.setItem('id-dispositivo', ${JSON.stringify(device)});` : ''} true`);
    v.started = Date.now();
    wc.loadURL(GAME_URL);
    return { ok: true, nick: typeof sessao.nick === 'string' ? sessao.nick : null };
  },
  lives(name, ...args) { return lives ? lives.action(name, ...args) : null; },

  // ── Premium ──
  premiumCheckout(email, coupon) { return premium.checkout(email, coupon); },
  premiumCoupon(code, email) { return premium.coupon(code, email); },
  premiumActivate(key) { return premium.activate(key); },
  premiumRelease(key, device) { return premium.release(String(key || ''), String(device || '')); },
  premiumLogout() { return premium.logout(); },
  premiumForgetKey() { return premium.forgetKey(); },
  premiumSync(force) { return premium.sync(!!force); },
  premiumPage() { shell.openExternal('https://multiidleverse.github.io/premium/'); },
  discordPage() { if (!SELFTEST) shell.openExternal('https://discord.gg/F9WTHt645W'); },

  // ── em massa ──
  reloadAll() { for (const id of views.keys()) actions.reload(id); },
  muteAll() {
    const on = config.data.accounts.filter((a) => a.enabled);
    const mute = on.some((a) => !a.muted);
    for (const a of on) { a.muted = mute; const v = views.get(a.id); if (v) v.view.webContents.setAudioMuted(mute); }
    config.save();
    return mute;
  },
  restockAll(on) {
    for (const a of config.data.accounts) { config.restock(a.id).on = !!on; applyPageSettings(a.id); }
    config.save();
  },

  // ── hunts ──
  hunts(only) {
    return config.data.accounts.map((a) => {
      const v = views.get(a.id);
      const r = v && v.report && Date.now() - v.lastReport < 5000 && v.report.connected ? v.report : null;
      const rows = hunts.summary(a.id);
      const cur = (r && r.hunt) || null;
      return { id: a.id, name: a.name, current: cur, rows, iconDbg: v && v.report && v.report.iconDbg ? { ...v.report.iconDbg, cache: iconCache.size } : null, advice: only === a.id && cur && v.est ? hunts.advise(rows, v.est, cur.pk && cur.pk.id, cur.pk && cur.pk.name) : null };
    });
  },

  // «Ir caçar»: pede ao jogo da conta a mesma troca de hunt do mapa. O servidor decide; esperamos um pouco para dizer o que respondeu.
  async huntGo(id, slug) {
    const v = views.get(id);
    if (!v || typeof slug !== 'string' || !/^[a-z0-9_-]{1,60}$/i.test(slug)) return { ok: false, why: 'conta ou hunt inválida' };
    let r;
    try { r = await v.view.webContents.executeJavaScript('window.__deckGame ? __deckGame.goHunt(' + JSON.stringify(slug) + ') : null'); } catch { r = null; }
    if (!r) return { ok: false, why: 'o jogo desta conta ainda não carregou' };
    if (!r.ok || r.already) return r;
    for (let i = 0; i < 6; i++) {
      await new Promise((res) => setTimeout(res, 500));
      let a = null;
      try { a = await v.view.webContents.executeJavaScript('window.__deckGame ? __deckGame.huntAnswer() : null'); } catch { a = null; }
      if (a && a.slug === slug) return { ok: true, done: true };
      if (a && a.refusal && a.refusal.at >= r.sentAt) return { ok: false, why: 'o jogo recusou: ' + a.refusal.text };
    }
    return { ok: true, done: false };
  },

  // Ícones das espécies (o deck só guarda o que a página do jogo desenhou); a tela pede os que faltam.
  icons(keys) {
    const out = {};
    for (const k of Array.isArray(keys) ? keys.slice(0, 400) : []) if (iconCache.has(String(k))) out[k] = iconCache.get(String(k));
    return out;
  },

  // ── ganhos, avisos, bandeja ──
  gains() { return watch ? watch.report() : null; },
  setAlerts(a) {
    if (!a || typeof a !== 'object') return;
    for (const k of Object.keys(config.data.alerts)) if (k in a) config.data.alerts[k] = !!a[k];
    config.save();
  },
  setReconnect(on) { config.data.reconnect = !!on; config.save(); },
  setWebhook(url) {
    const clean = String(url || '').trim();
    if (clean && !webhook.valid(clean, WEBHOOK_TEST)) return { error: 'isso não é um endereço de webhook do Discord' };
    config.data.webhook = clean;
    webhookError = null;
    config.save();
    pushState();
    return { ok: true };
  },
  testWebhook() { return sendWebhook('PokeIdle Deck RF', 'Os avisos no Discord estão funcionando.'); },

  // ── backup das contas ──
  async backupSave(password) {
    if (String(password || '').length < 8) return { error: 'use uma senha de pelo menos 8 caracteres' };
    const out = await dialog.showSaveDialog(win, { title: 'Salvar backup das contas', filters: [{ name: 'Backup do deck', extensions: ['pdbackup'] }],
      defaultPath: path.join(app.getPath('documents'), `pokeidle-deck-${new Date().toLocaleDateString('sv-SE')}.pdbackup`) });
    if (out.canceled || !out.filePath) return null;
    const sessions = {};
    const missing = [];
    for (const a of config.data.accounts) {
      const s = {};
      const v = views.get(a.id);
      if (v && v.view.webContents.getURL().startsWith(new URL(GAME_URL).origin)) {
        const game = await v.view.webContents.executeJavaScript("({ sessao: localStorage.getItem('sessao'), dispositivo: localStorage.getItem('id-dispositivo') })").catch(() => null);
        if (game && game.sessao) s.game = game;
      }
      if (!s.game) missing.push(a.name);
      for (const [site, domain] of [['twitch', 'twitch.tv'], ['kick', 'kick.com']]) {
        const cookies = await session.fromPartition(partitionOf(a.id)).cookies.get({ domain });
        if (cookies.length) s[site] = cookies.map((c) => `${c.name}=${c.value}`).join('; ');
      }
      sessions[a.id] = s;
    }
    fs.writeFileSync(out.filePath, backup.seal({ at: Date.now(), config: config.data, history: watch.history(), sessions }, password));
    return { ok: true, path: out.filePath, accounts: config.data.accounts.length, missing };
  },
  async backupRestore(password) {
    const pick = await dialog.showOpenDialog(win, { title: 'Restaurar backup', properties: ['openFile'], filters: [{ name: 'Backup do deck', extensions: ['pdbackup'] }] });
    if (pick.canceled || !pick.filePaths[0]) return null;
    let data;
    try { data = backup.open(fs.readFileSync(pick.filePaths[0], 'utf8'), password); } catch (e) { return { error: e.message }; }
    config.flush();
    fs.copyFileSync(config.file, `${config.file}.antes-da-restauracao-${new Date().toLocaleString('sv-SE').replace(/\D/g, '')}`);
    const online = new Set([...views].filter(([, v]) => v.report && v.report.connected && Date.now() - v.lastReport < 5000).map(([id]) => id));
    const before = { webhook: config.data.webhook, alerts: { ...config.data.alerts }, idle: { ...config.data.idle }, layout: config.data.layout };
    const result = backup.merge(config.data, data.config);
    const { alerts, idle, layout } = config.data;
    Object.assign(config.data, { alerts: before.alerts, idle: before.idle, layout: before.layout });
    actions.setAlerts(alerts);
    actions.setIdle(idle);
    actions.layout(layout);
    if (before.webhook || !webhook.valid(config.data.webhook, WEBHOOK_TEST)) config.data.webhook = before.webhook;
    for (const a of result.restored) config.data.restock[a.id] = sanitizeRestock(config.restock(a.id));
    config.flush();
    watch.importHistory(data.history);
    syncViews();
    for (const a of result.restored) {
      const v = views.get(a.id);
      if (!v) continue;
      v.view.webContents.setAudioMuted(a.muted);
      applyZoom(a.id);
      applyPageSettings(a.id);
    }
    const missing = [];
    const kept = new Set();
    for (const a of result.restored) {
      const s = data.sessions[a.id] || {};
      try {
        for (const [site, host, domain, name] of [['twitch', 'www.twitch.tv', 'twitch.tv', 'auth-token'], ['kick', 'kick.com', 'kick.com', 'session_token']]) {
          if (!s[site]) continue;
          const has = await session.fromPartition(partitionOf(a.id)).cookies.get({ domain, name });
          if (has.length) kept.add(a.name);
          else await lives.action('importSession', a.id, site, JSON.stringify({ site: host, cookies: s[site] }));
        }
        const v = views.get(a.id);
        const inUse = online.has(a.id) || (v && !(v.report && v.report.login)
          && await v.view.webContents.executeJavaScript("!!localStorage.getItem('sessao')").catch(() => false));
        if (inUse) { kept.add(a.name); continue; }
        const game = s.game ? await actions.importSession(a.id, JSON.stringify(s.game)) : null;
        if (!(game && game.ok)) missing.push(a.name);
      } catch {
        missing.push(a.name);
      }
    }
    pushState();
    return { ok: true, accounts: result.restored.length, skipped: result.skipped, missing, kept: [...kept] };
  },
  setTray(t) {
    if (!t || typeof t !== 'object') return null;
    if ('closeToTray' in t) config.data.tray.closeToTray = !!t.closeToTray;
    if ('startWithWindows' in t) {
      if (t.startWithWindows && !app.isPackaged) return 'só funciona no app instalado';
      config.data.tray.startWithWindows = !!t.startWithWindows;
      app.setLoginItemSettings({ openAtLogin: !!t.startWithWindows, args: ['--hidden'] });
    }
    config.save();
    return null;
  },
  testAlert() { notify('PokeIdle Deck RF', 'Os avisos estão funcionando.', null); },
  setIdle(i) {
    if (!i || typeof i !== 'object') return;
    if ('minutes' in i) config.data.idle.minutes = Math.min(120, Math.max(1, Math.trunc(Number(i.minutes) || 5)));
    if ('reload' in i) config.data.idle.reload = !!i.reload;
    config.save();
  },
  setLight(on) { config.data.light = !!on; config.save(); applyLight(); },
  async openPrey(id) {
    const v = views.get(id);
    if (!v) return false;
    if (config.data.focus !== id && config.data.layout === 'tabs') actions.focus(id);
    return v.view.webContents.executeJavaScript('window.__deckGame && __deckGame.openPrey()').catch(() => false);
  },
  async exportCsv() {
    const rep = watch.report();
    const out = await dialog.showSaveDialog(win, { title: 'Exportar ganhos', defaultPath: path.join(app.getPath('documents'), `pokeidle-ganhos-${rep.today}.csv`),
      filters: [{ name: 'Planilha (CSV)', extensions: ['csv'] }] });
    if (out.canceled || !out.filePath) return null;
    const q = (v) => `"${String(v).replace(/"/g, '""')}"`;
    const lines = [['Dia', 'Conta', 'Minutos', 'Ouro', 'Gastos', 'Ouro líquido', 'XP', 'Abates', 'Chefes', 'Capturas', 'Shinies vistos', 'Shinies capturados', 'Drops raros'].map(q).join(';')];
    for (const d of rep.days.slice().reverse()) {
      for (const a of d.accounts) {
        const rare = Object.entries(a.rareItems || {}).map(([k, n]) => `${k} x${n}`).join(', ');
        lines.push([d.day, a.name, Math.round(a.ms / 60000), a.gold, a.spent || 0, a.net, a.xp, a.kills, a.bosses, a.caps, a.shinySeen, a.shinies, rare]
          .map((v, i) => (i < 2 || i === 12 ? q(v) : Math.round(Number(v) || 0))).join(';'));
      }
    }
    fs.writeFileSync(out.filePath, '\ufeff' + lines.join('\r\n'));
    return out.filePath;
  },
  openUpdate() {
    if (updater && updater.status() && updater.status().ready) { quitting = true; updater.install(); return; }
    if (update && update.url) shell.openExternal(update.url);
  },
  openGameSite() { if (!SELFTEST) shell.openExternal('https://pokeidle.io/app'); },
  checkUpdate() { return checkUpdate(true); },
};

const WEBHOOK_TEST = !app.isPackaged && process.env.DECK_WEBHOOK_TEST; // servidor falso do autoteste
let webhookError = null;
async function sendWebhook(title, body) {
  if (!config.data.webhook) return 'cole o endereço do webhook primeiro';
  const r = await webhook.send(net.fetch, config.data.webhook, title, body);
  webhookError = r === true ? null : r;
  pushState();
  return r;
}
function notify(title, body, id) {
  notifyLog.push({ at: Date.now(), title, body, id });
  if (notifyLog.length > 50) notifyLog.shift();
  if (SELFTEST || !Notification.isSupported()) return;
  const n = new Notification({ title, body, icon: ICON, silent: false });
  shownNotes.add(n); // segura a referência para o clique funcionar
  n.on('click', () => showWindow());
  n.on('close', () => shownNotes.delete(n));
  setTimeout(() => shownNotes.delete(n), 10 * 60 * 1000);
  n.show();
}
// Versão nova: confere a última release no GitHub. No app instalado, baixa sozinho (src/updater.js).
const RELEASES = 'https://api.github.com/repos/multiidleverse/pokeidle-deck-rf/releases/latest';
let update = null; // { version, url } | { error }
let alerted = null; // versão já avisada
function alertUpdate() {
  if (!update || !update.version || alerted === update.version) return;
  const s = updater && updater.status();
  if (s && s.downloading) return;
  alerted = update.version;
  watch.alert('update', null, `Versão nova do deck: ${update.version}`, s && s.ready
    ? 'Clique em "Reiniciar para atualizar" na barra do deck. Se preferir, ela entra quando você sair do app.'
    : 'Clique em "Atualizar" na barra do deck para baixar o instalador.');
}
function setupUpdater() {
  const test = !app.isPackaged && process.env.DECK_UPDATE_FEED; // o autoteste aponta para um servidor local
  if (!test && (!app.isPackaged || SELFTEST)) return null;
  const { autoUpdater } = require('electron-updater');
  if (test) {
    const yml = path.join(app.getPath('userData'), 'update-teste.yml');
    fs.writeFileSync(yml, `provider: generic\nurl: ${test}\nupdaterCacheDirName: pokeidle-deck-selftest-updater\n`);
    autoUpdater.updateConfigPath = yml;
    autoUpdater.forceDevUpdateConfig = true;
    autoUpdater.autoInstallOnAppQuit = false;
  }
  return require('./updater').create({ autoUpdater, onChange: () => { alertUpdate(); pushState(); } });
}
const newer = (a, b) => { const x = a.split('.').map(Number); const y = b.split('.').map(Number); for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); } return false; };
async function checkUpdate(manual) {
  try {
    const r = await net.fetch(process.env.DECK_RELEASES || RELEASES, { headers: { 'User-Agent': 'pokeidle-deck', Accept: 'application/vnd.github+json' } });
    if (r.status === 404) { update = { error: 'o repositório é privado: o GitHub não mostra as releases sem login' }; return update; }
    if (!r.ok) { update = { error: `GitHub respondeu ${r.status}` }; return update; }
    const j = await r.json();
    const v = String(j.tag_name || '').replace(/^v/, '');
    if (/^\d+\.\d+\.\d+$/.test(v) && newer(v, app.getVersion())) {
      update = { version: v, url: j.html_url };
      if (updater) updater.download(); // não espera: o andamento chega pelo onChange
      alertUpdate();
    } else update = { current: true, checked: Date.now() };
  } catch (e) { update = { error: 'sem internet ou GitHub fora' }; }
  pushState();
  return update;
}

function showWindow() {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function sanitizeRestock(c) {
  const r = (x) => ({ on: !!(x && x.on), id: Math.trunc(Number(x && x.id) || 0),
    keep: Math.max(0, Math.trunc(Number(x && x.keep) || 0)), below: Math.max(0, Math.trunc(Number(x && x.below) || 0)) });
  return { on: !!c.on, potions: r(c.potions), revives: r(c.revives), balls: r(c.balls), potionFirst: !!c.potionFirst,
    goldFloor: Math.max(0, Math.trunc(Number(c.goldFloor) || 0)) };
}
const find = (id) => config.data.accounts.find((a) => a.id === id);

// ───────────────────────── IPC ─────────────────────────
function setupIpc() {
  // Menu do sistema pedido pela interface (o ⋯ de cada conta): devolve o id escolhido ou null.
  ipcMain.handle('deck:menu', (e, items) => new Promise((resolve) => {
    if (!uiView || e.sender !== uiView.webContents || !Array.isArray(items)) return resolve(null);
    const menu = Menu.buildFromTemplate(items.slice(0, 20).map((i) => (i.type === 'separator' ? { type: 'separator' }
      : { label: String(i.label).slice(0, 80), enabled: i.enabled !== false, click: () => resolve(String(i.id)) })));
    menu.popup({ window: win, callback: () => setTimeout(() => resolve(null), 200) });
  }));
  ipcMain.on('game:boot', (e) => {
    const id = accountOf(e.sender);
    e.returnValue = id ? { source: INJECT_SOURCE, premium: premium ? premium.source() : null,
      config: { restock: config.restock(id), reduceMotion: config.data.reduceMotion } } : null;
  });
  ipcMain.on('game:report', (e, r) => {
    const id = accountOf(e.sender);
    const v = id && views.get(id);
    if (!v || !r || typeof r !== 'object') return;
    if (r.icons && typeof r.icons === 'object') {
      for (const [k, url] of Object.entries(r.icons)) if (/^[0-9]{1,9}$/.test(k) && typeof url === 'string' && url.startsWith('data:image/png;base64,') && url.length < 20000 && iconCache.get(k) !== url) { iconCache.set(k, url); iconDirty = true; }
      r.icons = null;
    }
    if (r.est) {
      if (r.est.full || !v.est) v.est = r.est;
      else { // só os números mudam; o resto da ficha da hunt já está guardado
        const by = new Map(v.est.list.map((h) => [h.slug, h]));
        for (const n of r.est.list) Object.assign(by.get(n.slug) || {}, n);
        v.est = { ...v.est, at: r.est.at, level: r.est.level, simPk: r.est.simPk, model: r.est.model };
      }
      r.est = null;
    }
    v.report = r;
    v.lastReport = Date.now();
    // Conta ainda com o nome padrão ("Conta 4"): passa a se chamar como o personagem. Nome que você escolheu não é tocado.
    if (typeof r.nick === 'string' && r.nick.trim()) {
      const acc = find(id);
      const nick = r.nick.trim().slice(0, 40);
      if (acc && /^Conta \d+$/.test(acc.name) && !config.data.accounts.some((x) => x !== acc && x.name === nick)) { acc.name = nick; config.save(); }
    }
    if (lives && r.official) lives.onOfficial(r.official);
    if (lives && r.linked) lives.onLinked(id, r.linked);
    if (lives) lives.onBonus(id, (r.connected && r.bonus) || null);
    if (watch) watch.onReport(id, r);
    if (hunts) hunts.onReport(id, r);
  });
  ipcMain.on('game:event', (e, ev) => {
    const id = accountOf(e.sender);
    if (id && watch && ev && typeof ev === 'object' && ['shiny', 'shinySeen', 'rare', 'market'].includes(ev.kind)) watch.onEvent(id, ev);
  });
  ipcMain.on('game:click', (e, c) => {
    const from = accountOf(e.sender);
    if (process.env.DECK_DIAG) {
      clickLog.push({ at: new Date().toLocaleTimeString('pt-BR'), from: from ? (find(from) || {}).name : 'desconhecida', text: c && String(c.text || '').slice(0, 40), echo: !!config.data.echo });
      if (clickLog.length > 30) clickLog.shift();
    }
    if (!from || !config.data.echo || !c || typeof c.path !== 'string') return;
    const click = { path: String(c.path).slice(0, 2000), tag: String(c.tag || '').slice(0, 20), text: String(c.text || '').slice(0, 80),
      fx: Math.min(1, Math.max(0, Number(c.fx) || 0.5)), fy: Math.min(1, Math.max(0, Number(c.fy) || 0.5)) };
    for (const [id, v] of views) {
      if (id === from) continue;
      v.view.webContents.executeJavaScript(`window.__deckGame && __deckGame.replayClick(${JSON.stringify(click)})`).catch(() => {});
    }
  });
  ipcMain.on('game:key', (e, k) => {
    if (k === 'F11' && win) win.setFullScreen(!win.isFullScreen());
    if (k === 'F5') { const id = accountOf(e.sender); if (id) actions.reload(id); }
    if (k === 'Ctrl+F5') actions.reloadAll();
    const m = /^Ctrl\+([1-4])$/.exec(k);
    if (m) { const a = config.data.accounts[Number(m[1]) - 1]; if (a) actions.focus(a.id); }
  });

  const fromUi = (e) => uiView && e.sender === uiView.webContents;
  ipcMain.handle('deck:state', (e) => (fromUi(e) ? state() : null));
  ipcMain.handle('deck:action', async (e, name, ...args) => {
    if (!fromUi(e) || !Object.prototype.hasOwnProperty.call(actions, name)) return null;
    const out = await actions[name](...args);
    pushState();
    return out === undefined ? null : out;
  });
  ipcMain.on('deck:rects', (e, rects) => {
    if (!fromUi(e) || !rects || typeof rects !== 'object') return;
    lastRects = rects;
    layoutViews();
  });
}

// ───────────────────────── janela ─────────────────────────
function createWindow() {
  win = new BaseWindow({ width: 1500, height: 900, minWidth: 800, minHeight: 500, backgroundColor: '#0f1115',
    title: 'PokeIdle Deck RF', icon: ICON, show: !HIDDEN || !!SELFTEST });
  Menu.setApplicationMenu(null);
  uiView = new WebContentsView({ webPreferences: { preload: path.join(__dirname, 'preload-ui.js'), contextIsolation: true, sandbox: true } });
  win.contentView.addChildView(uiView); // antes das contas: a interface fica por baixo delas
  const fit = () => { const b = win.getContentBounds(); uiView.setBounds({ x: 0, y: 0, width: b.width, height: b.height }); };
  fit();
  win.on('resize', fit);
  for (const ev of ['hide', 'show', 'minimize', 'restore']) win.on(ev, () => applyLight());
  win.on('enter-full-screen', fit);
  win.on('leave-full-screen', fit);
  uiView.webContents.loadFile(path.join(__dirname, '..', 'ui', 'index.html'));
  uiView.webContents.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return;
    if (input.key === 'F11') win.setFullScreen(!win.isFullScreen());
    if (input.key === 'F5') {
      e.preventDefault();
      if (input.control) actions.reloadAll();
      else if (config.data.focus) actions.reload(config.data.focus);
    }
  });
  // Fechar a janela deixa o deck rodando na bandeja (o Sair de verdade fica no menu da bandeja).
  win.on('close', (e) => {
    if (quitting || SELFTEST || !config.data.tray.closeToTray) return;
    e.preventDefault();
    win.hide();
    if (!config.data.tray.told) {
      config.data.tray.told = true;
      config.save();
      notify('O PokeIdle Deck RF continua aberto', 'As contas seguem rodando. Para sair de vez, use o ícone na bandeja (perto do relógio) → Sair.', null);
    }
  });
  win.on('closed', () => {
    win = null;
    if (config) config.flush();
    if (watch) watch.flush();
    if (hunts) hunts.flush();
    if (lives) lives.shutdown();
    app.quit();
  });
}

function quit() { quitting = true; if (win) win.close(); else app.quit(); }

function createTray() {
  tray = new Tray(nativeImage.createFromPath(path.join(__dirname, '..', 'ui', 'tray.png')));
  tray.setToolTip('PokeIdle Deck RF');
  const menu = () => Menu.buildFromTemplate([
    { label: 'Abrir o deck', click: showWindow },
    { type: 'separator' },
    { label: 'Recarregar todas as contas', click: () => actions.reloadAll() },
    { label: 'Silenciar / ligar o som de todas', click: () => { actions.muteAll(); pushState(); } },
    { type: 'separator' },
    { label: 'Fechar a janela vai para a bandeja', type: 'checkbox', checked: config.data.tray.closeToTray,
      click: (i) => { actions.setTray({ closeToTray: i.checked }); pushState(); } },
    { label: 'Iniciar com o Windows', type: 'checkbox', checked: config.data.tray.startWithWindows, enabled: app.isPackaged,
      click: (i) => { actions.setTray({ startWithWindows: i.checked }); pushState(); } },
    { type: 'separator' },
    { label: 'Sair', click: quit },
  ]);
  tray.on('click', showWindow);
  tray.on('right-click', () => tray.popUpContextMenu(menu()));
}

// Rodando pelo código, o Electron cria o atalho "Electron" no Menu Iniciar com este id; se fosse o mesmo do app
// instalado, o Windows mostraria o deck com o nome e o ícone do Electron.
app.setAppUserModelId(app.isPackaged ? 'rf.pokeidle.deck' : 'rf.pokeidle.deck.dev');
app.on('before-quit', () => { quitting = true; saveIcons(); });

app.whenReady().then(() => {
  app.userAgentFallback = cleanUA(app.userAgentFallback);
  config = new Config(app.getPath('userData'));
  premium = require('./premium').create({ dataDir: app.getPath('userData'), fetch: (...a) => net.fetch(...a), isPackaged: app.isPackaged,
    // Só abre o checkout do Mercado Pago (https). No autoteste não abre navegador nenhum.
    openUrl: (u) => { if (!SELFTEST && /^https:\/\//.test(u)) shell.openExternal(u); },
    poll: SELFTEST ? 1000 : 15000,
    onChange: (src, stateOnly) => { if (!stateOnly) pushPremium(src); pushState(); } });
  setupIpc();
  createWindow();
  const nameOf = (id) => (find(id) || config.data.removed.find((a) => a.id === id) || { name: 'conta removida' }).name;
  watch = require('./watch').create({ config, dataDir: app.getPath('userData'), views, accounts: () => config.data.accounts, nameOf, notify,
    forward: (title, body) => { if (config.data.webhook) sendWebhook(title, body); },
    reload: (id) => actions.reload(id), fast: !!process.env.DECK_FAST });
  hunts = huntsLib.create({ file: path.join(app.getPath('userData'), 'hunts.json') });
  iconFile = path.join(app.getPath('userData'), 'icons.json');
  loadIcons();
  setInterval(() => { watch.tick(); hunts.flush(); saveIcons(); }, 5000);
  // sem atualizador o deck funciona do mesmo jeito, só volta a oferecer o link
  try { updater = setupUpdater(); } catch (e) { console.error('atualização automática desligada:', e); }
  if (!SELFTEST || process.env.DECK_RELEASES) { setTimeout(() => checkUpdate(false), 15000); setInterval(() => checkUpdate(false), 6 * 3600 * 1000); }
  lives = require('./lives').create({ config, partitionOf, prepareSession, accounts: () => config.data.accounts, pushState,
    alert: (kind, id, title, body) => watch.alert(kind, id, title, body) });
  if (!SELFTEST) createTray();
  for (const a of config.data.accounts) prepareSession(a.id);
  syncViews();
  premium.sync();
  setInterval(pushState, 1000);
  // Guarda de memória: se o conjunto do deck passar do limite, reabre os players de live (a causa dos travamentos de horas) e avisa.
  if (!SELFTEST) setInterval(memoryGuard, 60 * 1000);
  // Diagnóstico: grava o estado (sem tokens nem cookies) em diag.json a cada 5 s.
  if (process.env.DECK_DIAG) {
    const file = path.join(app.getPath('userData'), 'diag.json');
    setInterval(() => {
      try {
        const livesCfg = lives.action('getConfig');
        const pts = {};
        for (const [k, v] of lives._debug.points) pts[k.replace(/^[^:]+/, (id) => (find(id) || {}).name || id)] = v;
        fs.writeFileSync(file, JSON.stringify({
          at: new Date().toISOString(),
          state: state(),
          accounts: config.data.accounts.map((a) => {
            const v = views.get(a.id);
            const r = v && v.report;
            return { name: a.name, url: r && r.url, login: r && r.login, connected: r && r.connected, ultra: r && r.ultra,
              gains: r && r.gains, prey: r && r.prey, closed: r && r.closed, kinds: r && r.kinds, stats: watch.brief(a.id),
              light: v && v.light, cpu: v ? (() => { const pid = v.view.webContents.getOSProcessId(); const m = app.getAppMetrics().find((x) => x.pid === pid); return m ? Math.round(m.cpu.percentCPUUsage * 10) / 10 : null; })() : null,
              rare: r && r.rare, idleFor: r && r.idleFor, low: r && r.low,
              restockConfig: config.restock(a.id), restock: r && r.restock, official: r && r.official, linked: r && r.linked };
          }),
          lives: { ...livesCfg, accounts: livesCfg.accounts.map((a) => ({ ...a, id: undefined })) },
          slots: [...lives._debug.slots].map(([id, m]) => ({ account: (find(id) || {}).name,
            twitch: m.twitch.map((s) => ({ channel: s.channel, why: s.why, playing: s.playing, time: s.time, reloads: s.reloads })),
            kick: m.kick.map((s) => ({ channel: s.channel, why: s.why, playing: s.playing, time: s.time, reloads: s.reloads })) })),
          points: pts,
          clicks: clickLog,
          alerts: notifyLog.map((n) => ({ ...n, at: new Date(n.at).toLocaleTimeString('pt-BR'), id: undefined })),
          echo: config.data.echo,
          memguard: memoryGuard.info(),
        }, null, 2));
      } catch (e) { fs.writeFileSync(file, JSON.stringify({ error: String(e && e.stack) })); }
    }, 5000);
  }
  if (SELFTEST) require('./selftest').run({ app, ui: () => uiView, win: () => win, actions, views, config, state, injectSource: INJECT_SOURCE, lives, watch, notifyLog, dialog, GAME_URL, mode: SELFTEST.split('=')[1] || 'game' });
});

app.on('window-all-closed', () => { if (config) config.flush(); if (watch) watch.flush(); if (hunts) hunts.flush(); app.quit(); });
// Abrir o deck de novo mostra a janela; "--quit" fecha o que está rodando (útil para atualizar).
app.on('second-instance', (_e, argv) => { if (argv.includes('--quit')) quit(); else showWindow(); });

module.exports = { TOOLBAR };
