// Lives da Twitch e da Kick: players escondidos e mudos por conta (na partição da conta, então com o
// login dela), escolha dos canais pela lista oficial que o jogo manda, vigia de vídeo parado, baú,
// resgate automático, central de pontos e bloqueio de anúncios.
const { BrowserWindow, session, net } = require('electron');
const fs = require('fs');
const path = require('path');
const refund = require('./refund');
const boost = require('./bonus');

const SITES = ['twitch', 'kick'];
const TWITCH_CLIENT_ID = 'kimne78kx3ncx6brgo4mv6wki5h1ko';
const REWARDS = [
  { key: 'xp', label: 'XP', word: '\\bxp\\b' },
  { key: 'capture', label: 'Captura', word: 'captur' },
  { key: 'shiny', label: 'Shiny', word: 'lure|shiny' },
];
const WORDS = REWARDS.map((r) => r.word);
const LOGIN_URL = { twitch: 'https://www.twitch.tv/login', kick: 'https://kick.com/' };
const FRESH = 5 * 60 * 1000;
const WATCH_EVERY = 30 * 1000;
const RECYCLE_MIN = 60 * 60 * 1000; // cada player é fechado e reaberto depois de 60 a 90 min: o vídeo da Twitch/Kick acumula memória
const RECYCLE_SPREAD = 30 * 60 * 1000; // sorteio por player, para não reabrir todos juntos
const POINTS_EVERY = 2 * 60 * 1000;
const CHECK_EVERY = 2 * 60 * 1000;
const RETRY_WAIT = 30 * 60 * 1000;
const BONUS_STALE = 2 * 60 * 1000; // sem relatório do jogo há mais que isto, o tempo do bônus é desconhecido
const BONUS_LOCK = 10 * 60 * 1000; // espera o jogo mostrar o bônus resgatado antes de resgatar o mesmo de novo
const AD_URLS = ['*://*.googlesyndication.com/*', '*://*.doubleclick.net/*', '*://*.googleadservices.com/*', '*://*.adtrafficquality.google/*',
  '*://*.amazon-adsystem.com/*', '*://imasdk.googleapis.com/*', '*://*.imasdk.googleapis.com/*', '*://*.scorecardresearch.com/*', '*://*.adnxs.com/*'];
const PLAY_JS = `(() => {
  document.querySelector('[data-a-target="player-overlay-mature-accept"], [data-a-target="content-classification-gate-overlay-start-watching-button"]')?.click();
  const v = document.querySelector('video');
  if (!v) return 'sem';
  v.muted = true;
  if (v.paused) v.play().catch(() => {});
  return [v.paused, v.readyState, v.currentTime].join(' ');
})()`;

const SCRIPTS = {
  twitch: fs.readFileSync(path.join(__dirname, '..', 'game', 'twitch.js'), 'utf8').replace(/^\s*\/\/.*$/gm, '').trim(),
  kick: fs.readFileSync(path.join(__dirname, '..', 'game', 'kick.js'), 'utf8').replace(/^\s*\/\/.*$/gm, '').trim(),
};

const playerUrl = (site, channel, pause) => site === 'twitch'
  ? `https://player.twitch.tv/?channel=${encodeURIComponent(channel)}&parent=twitch.tv&player=popout&muted=true${pause ? '&autoplay=false&deckpause=1' : ''}`
  : `https://player.kick.com/${encodeURIComponent(channel)}?muted=true${pause ? '&autoplay=false&deckpause=1' : ''}`;

function create({ config, partitionOf, accounts, pushState, alert = () => {} }) {
  const official = { twitch: null, kick: null }; // { list, at }
  const extrasLive = new Map(); // "site:canal" → bool
  const slots = new Map(); // id → { twitch: [slot], kick: [slot] }
  const tools = new Map(); // "id:site" → { win, at }
  const loginWins = new Map(); // "id:site" → BrowserWindow
  const logins = new Map(); // "id:site" → bool
  const points = new Map(); // "id:site:canal" → { points, at, rewards, channelId, error }
  const liveWc = new Set(); // webContents ids dos players (bloqueio de anúncios)
  const events = []; // registro das lives
  const pstate = new Map(); // "id:site:canal" → { retryAt, claimRetryAt, e o estado de refund.js }
  const linked = new Map(); // "id:site" → bool (o jogo diz se a conta está ligada à Twitch/Kick)
  const warned = new Set(); // "id:site" já avisada de que falta vincular
  const bonuses = new Map(); // id → { twitch: {xp, captura, shiny} | null, kick }
  const locks = new Map(); // "id:site:tipo" → { at, until }
  let pausedUntil = 0;
  let lastCheck = 0;

  const L = () => config.data.lives;
  const active = () => L().on && !(pausedUntil > Date.now());
  const note = (text) => { events.push(`${new Date().toLocaleTimeString('pt-BR')} ${text}`); if (events.length > 80) events.shift(); };

  function prepareSession(ses) {
    ses.webRequest.onBeforeRequest({ urls: AD_URLS }, (d, cb) => cb({ cancel: liveWc.has(d.webContentsId) }));
  }

  // ───────── lista oficial (vem do socket do jogo de qualquer conta) ─────────
  function onOfficial(o) {
    let changed = false;
    for (const site of SITES) {
      const list = Array.isArray(o[site]) ? o[site] : null;
      if (!list) continue;
      const key = (l) => l.map((s) => `${s.channel}${s.live ? 1 : 0}${s.active ? 1 : 0}`).join(',');
      if (!official[site] || key(official[site].list) !== key(list) || Date.now() - official[site].at > FRESH) changed = true;
      official[site] = { list, at: Date.now() };
    }
    if (changed && active()) sync();
  }
  function onLinked(id, l) {
    for (const site of SITES) if (typeof l[site] === 'boolean') linked.set(`${id}:${site}`, l[site]);
  }

  function onBonus(id, b) { bonuses.set(id, { at: Date.now(), b }); }
  const bonusOf = (id) => { const x = bonuses.get(id); return x && Date.now() - x.at <= BONUS_STALE ? x.b : null; };
  function pause(minutes) {
    pausedUntil = minutes > 0 ? Date.now() + Math.min(24 * 60, minutes) * 60 * 1000 : 0;
    note(pausedUntil ? `lives pausadas por ${boost.leftText(pausedUntil - Date.now())}` : 'lives retomadas');
    sync();
  }
  // Modo "só quando estiver acabando": pode gastar agora neste site?
  function bonusAllows(id, site, redeem, now) {
    if (redeem.when !== 'ending') return true;
    const current = bonusOf(id);
    if (boost.ending(current, site, redeem.reward, now) !== 'yes') return false;
    const lock = locks.get(`${id}:${site}:${redeem.reward}`);
    const until = Number(current[site][boost.REWARD_TYPE[redeem.reward]]) || 0;
    return !lock || now - lock.at >= BONUS_LOCK || until > lock.until;
  }

  // Resgate que vale para este canal: o da conta, mudado pela exceção da plataforma e depois pela do canal.
  function redeemOf(id, site, channel) {
    const { redeem } = config.livesFor(id);
    const over = redeem.over || {};
    return { ...redeem, ...(over[site] || {}), ...(channel ? over[`${site}:${channel}`] || {} : {}) };
  }

  // Por que o resgate automático desta conta não está saindo (ou null).
  function stoppedReason(id, site) {
    const key = `${id}:${site}`;
    const redeem = redeemOf(id, site, null);
    if (!redeem.on) return null;
    if (linked.get(key) === false) return `a ${site === 'twitch' ? 'Twitch' : 'Kick'} não está vinculada no jogo; vincule lá e o deck volta a resgatar sozinho`;
    const now = Date.now();
    if (redeem.when === 'ending' && boost.ending(bonusOf(id), site, redeem.reward, now) === 'unknown') return 'o jogo ainda não informou o tempo do bônus, então não resgato';
    const paused = [...pstate].filter(([k, ps]) => k.startsWith(`${key}:`) && ps.pausedUntil > now);
    if (!paused.length) return null;
    const at = new Date(Math.min(...paused.map(([, ps]) => ps.pausedUntil))).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    return `os pontos voltaram duas vezes em ${paused.map(([k]) => k.slice(key.length + 1)).join(', ')}; tento de novo às ${at}`;
  }

  const officialList = (site) => (official[site] && Date.now() - official[site].at < FRESH ? official[site].list : []);

  /** Canais no ar com o bônus ligado (ordem do jogo), depois os extras no ar. */
  function liveChannels(site) {
    const out = officialList(site).filter((s) => s.active && s.live).map((s) => s.channel);
    for (const c of L().extras[site] || []) if (!out.includes(c) && extrasLive.get(`${site}:${c}`)) out.push(c);
    return out;
  }
  function allChannels(site) {
    const out = officialList(site).filter((s) => s.active).map((s) => s.channel);
    for (const c of L().extras[site] || []) if (!out.includes(c)) out.push(c);
    return out;
  }

  // ───────── players ─────────
  function openPlayer(id, site, channel, pause) {
    const w = new BrowserWindow({
      show: false, width: 640, height: 360, skipTaskbar: true,
      webPreferences: { partition: partitionOf(id), offscreen: true, backgroundThrottling: false, sandbox: true, contextIsolation: true,
        autoplayPolicy: 'no-user-gesture-required', preload: path.join(__dirname, 'preload-live.js') },
    });
    const wc = w.webContents;
    wc.setFrameRate(1);
    wc.setAudioMuted(true);
    liveWc.add(wc.id);
    const wcId = wc.id;
    w.on('closed', () => liveWc.delete(wcId));
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
    wc.loadURL(playerUrl(site, channel, pause)).catch(() => {});
    return w;
  }

  function closeSlot(slot) {
    if (slot.win && !slot.win.isDestroyed()) slot.win.destroy();
    slot.win = null;
  }

  function sync() {
    const on = active();
    const wanted = new Set();
    for (const acc of accounts()) {
      if (!on || !acc.enabled) continue;
      const opts = config.livesFor(acc.id);
      // Sem login no site, o player não junta pontos: nem abre.
      const usable = (site) => opts.sites[site] && L().perSite[site] > 0 && logins.get(`${acc.id}:${site}`);
      if (!SITES.some(usable)) continue;
      wanted.add(acc.id);
      if (!slots.has(acc.id)) slots.set(acc.id, { twitch: [], kick: [] });
      const mine = slots.get(acc.id);
      for (const site of SITES) {
        const max = usable(site) ? Math.max(0, Math.min(4, Number(L().perSite[site]) || 0)) : 0;
        const live = liveChannels(site);
        const plan = [];
        for (let i = 0; i < max; i++) {
          const pin = opts.pinned[site][i];
          if (pin && live.includes(pin) && !plan.includes(pin)) plan[i] = { channel: pin, why: 'fixada' };
        }
        for (let i = 0; i < max; i++) {
          if (plan[i]) continue;
          const c = live.find((x) => !plan.some((p) => p && p.channel === x));
          plan[i] = c ? { channel: c, why: officialList(site).some((s) => s.channel === c) ? 'oficial' : 'extra' } : null;
        }
        const list = mine[site];
        while (list.length > max) closeSlot(list.pop());
        for (let i = 0; i < max; i++) {
          const want = plan[i];
          let slot = list[i];
          if (!slot) slot = list[i] = { site, channel: null, why: null, win: null, playing: null, time: null, stalls: 0, retries: 0, reloads: 0 };
          if (!want) { if (slot.win) note(`${acc.name}: ${slot.channel} saiu (${site})`); closeSlot(slot); slot.channel = null; slot.why = null; continue; }
          if (slot.channel === want.channel && slot.win && !slot.win.isDestroyed()) { slot.why = want.why; continue; }
          closeSlot(slot);
          Object.assign(slot, { channel: want.channel, why: want.why, playing: null, time: null, stalls: 0, retries: 0, reloads: 0 });
          slot.win = openPlayer(acc.id, site, want.channel, false);
          slot.openedAt = Date.now();
          slot.recycleAt = slot.openedAt + RECYCLE_MIN + Math.random() * RECYCLE_SPREAD;
          note(`${acc.name}: tocando ${want.channel} (${site}, ${want.why})`);
        }
      }
    }
    for (const [id, mine] of slots) {
      if (wanted.has(id)) continue;
      for (const site of SITES) mine[site].forEach(closeSlot);
      slots.delete(id);
    }
    pushState();
  }

  // Fecha e reabre o player (renderer novo = memória e GPU zeradas). Sem `all`, só os que já passaram da hora.
  function recycle(all = false) {
    const t = Date.now();
    let n = 0;
    for (const [id, mine] of slots) {
      for (const site of SITES) {
        for (const slot of mine[site]) {
          if (!slot.channel || !slot.win || slot.win.isDestroyed()) continue;
          if (!all && !(slot.recycleAt && t >= slot.recycleAt)) continue;
          closeSlot(slot);
          Object.assign(slot, { playing: null, time: null, stalls: 0, retries: 0 });
          slot.win = openPlayer(id, site, slot.channel, false);
          slot.openedAt = t;
          slot.recycleAt = t + RECYCLE_MIN + Math.random() * RECYCLE_SPREAD;
          n++;
        }
      }
    }
    if (n) note(`${n} player${n > 1 ? 's' : ''} reaberto${n > 1 ? 's' : ''} (${all ? 'memória alta' : 'limpeza periódica'})`);
    return n;
  }

  // ───────── vigia: o vídeo anda? ─────────
  async function watch() {
    recycle(false);
    for (const [, mine] of slots) {
      for (const site of SITES) {
        for (const slot of mine[site]) {
          if (!slot.win || slot.win.isDestroyed()) continue;
          let r = 'travada';
          try { r = await withTimeout(slot.win.webContents.executeJavaScript(PLAY_JS), 10000); } catch { /* travou */ }
          const [paused, , t] = String(r).split(' ');
          const time = Number(t);
          const moving = paused === 'false' && Number.isFinite(time) && (slot.time == null || time > slot.time);
          if (Number.isFinite(time)) slot.time = time;
          if (moving) { slot.playing = true; slot.stalls = 0; slot.retries = 0; continue; }
          slot.playing = false;
          slot.stalls++;
          if (slot.stalls >= (2 << Math.min(slot.retries, 2))) {
            slot.retries++;
            slot.reloads++;
            slot.stalls = 0;
            slot.time = null;
            note(`${slot.channel} (${site}) parado: recarregando`);
            slot.win.webContents.loadURL(playerUrl(site, slot.channel, false)).catch(() => {});
          }
        }
      }
    }
    pushState();
  }

  // ───────── logins e credenciais (lidos dos cookies da partição; nunca gravados) ─────────
  async function creds(id, site) {
    const ses = session.fromPartition(partitionOf(id));
    const get = async (domain, name) => {
      const list = await ses.cookies.get({ domain, name });
      return list[0] ? list[0].value : null;
    };
    if (site === 'twitch') {
      const token = await get('twitch.tv', 'auth-token');
      return token ? { token, device: await get('twitch.tv', 'unique_id') } : null;
    }
    const raw = await get('kick.com', 'session_token');
    return raw ? { token: decodeURIComponent(raw) } : null;
  }
  async function refreshLogins() {
    let changed = false;
    for (const acc of accounts()) {
      for (const site of SITES) {
        const key = `${acc.id}:${site}`;
        const now = !!(await creds(acc.id, site));
        if (logins.get(key) !== now) changed = true;
        if (logins.get(key) === true && !now && L().on && config.livesFor(acc.id).sites[site]) {
          alert('livesLogin', acc.id, `${acc.name}: saiu o login da ${site === 'twitch' ? 'Twitch' : 'Kick'}`, 'As lives desta conta pararam. Entre de novo ou importe a sessão no painel Lives.');
        }
        logins.set(key, now);
      }
    }
    if (changed && L().on) sync();
  }

  function openLogin(id, site) {
    const key = `${id}:${site}`;
    const old = loginWins.get(key);
    if (old && !old.isDestroyed()) { old.focus(); return; }
    const acc = accounts().find((a) => a.id === id);
    const w = new BrowserWindow({ width: 900, height: 780, autoHideMenuBar: true, title: `${acc ? acc.name : ''}: entrar na ${site === 'twitch' ? 'Twitch' : 'Kick'}`,
      webPreferences: { partition: partitionOf(id), sandbox: true, contextIsolation: true } });
    w.webContents.setWindowOpenHandler(() => ({ action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: true,
      webPreferences: { partition: partitionOf(id), sandbox: true, contextIsolation: true } } }));
    w.loadURL(LOGIN_URL[site]);
    loginWins.set(key, w);
    w.on('closed', async () => {
      loginWins.delete(key);
      await afterLogin(id, site);
    });
  }

  async function afterLogin(id, site) {
    await refreshLogins();
    // Recarrega os players e fecha o player de ferramenta da conta, para pegarem o login novo.
    const mine = slots.get(id);
    if (mine) for (const slot of mine[site]) if (slot.win && !slot.win.isDestroyed()) slot.win.webContents.reload();
    const t = tools.get(`${id}:${site}`);
    if (t) { if (!t.win.isDestroyed()) t.win.destroy(); tools.delete(`${id}:${site}`); }
    pushState();
  }

  // Importa o login feito no navegador normal: os cookies que a página da Twitch/Kick enxerga
  // (document.cookie), gravados na partição da conta. Nada disso vai para log ou config.
  const COOKIE_HOST = { twitch: { domain: '.twitch.tv', url: 'https://www.twitch.tv', need: 'auth-token', host: /(^|\.)twitch\.tv$/ },
    kick: { domain: '.kick.com', url: 'https://kick.com', need: 'session_token', host: /(^|\.)kick\.com$/ } };
  async function importSession(id, site, text) {
    const spec = COOKIE_HOST[site];
    if (!spec || !accounts().some((a) => a.id === id)) return { error: 'conta ou site inválido' };
    let data;
    try { data = JSON.parse(String(text || '').trim()); } catch { return { error: 'o texto colado não é o que o comando copia' }; }
    if (!data || typeof data.site !== 'string' || !spec.host.test(data.site)) {
      return { error: `isso veio de ${(data && data.site) || 'outro lugar'}; rode o comando numa aba da ${site === 'twitch' ? 'Twitch' : 'Kick'}` };
    }
    const pairs = String(data.cookies || '').split(/;\s*/).map((p) => { const i = p.indexOf('='); return i > 0 ? [p.slice(0, i).trim(), p.slice(i + 1)] : null; })
      .filter((p) => p && /^[A-Za-z0-9_\-.]{1,80}$/.test(p[0]) && p[1].length <= 8192);
    if (!pairs.some(([n, v]) => n === spec.need && v)) return { error: `não veio o login (${spec.need}); entre na ${site === 'twitch' ? 'Twitch' : 'Kick'} nesse navegador antes` };
    const ses = session.fromPartition(partitionOf(id));
    const expirationDate = Math.floor(Date.now() / 1000) + 180 * 24 * 3600;
    let n = 0;
    for (const [name, value] of pairs) {
      try { await ses.cookies.set({ url: spec.url, domain: spec.domain, path: '/', name, value, secure: true, sameSite: 'no_restriction', expirationDate }); n++; } catch { /* cookie recusado: segue */ }
    }
    await ses.cookies.flushStore();
    const acc = accounts().find((a) => a.id === id);
    note(`${acc.name}: sessão da ${site === 'twitch' ? 'Twitch' : 'Kick'} importada (${n} cookies)`);
    await afterLogin(id, site);
    return { ok: true, cookies: n, login: !!logins.get(`${id}:${site}`) };
  }

  // ───────── rodar os scripts de pontos num player da conta ─────────
  function hostFor(id, site, channel) {
    const mine = slots.get(id);
    const playing = mine && mine[site].find((s) => s.win && !s.win.isDestroyed() && (!channel || s.channel === channel));
    const any = mine && mine[site].find((s) => s.win && !s.win.isDestroyed());
    if (playing || any) return Promise.resolve((playing || any).win);
    const key = `${id}:${site}`;
    let t = tools.get(key);
    if (t && !t.win.isDestroyed()) { t.at = Date.now(); return t.ready; }
    const first = channel || allChannels(site)[0] || (site === 'twitch' ? 'twitch' : 'kick');
    const win = openPlayer(id, site, first, true);
    const ready = new Promise((res) => {
      win.webContents.once('did-finish-load', () => setTimeout(() => res(win), 2500));
      setTimeout(() => res(win), 20000);
    });
    t = { win, at: Date.now(), ready };
    tools.set(key, t);
    return ready;
  }

  async function runScript(id, site, channel, args) {
    const c = await creds(id, site);
    if (!c) return { error: `entre na ${site === 'twitch' ? 'Twitch' : 'Kick'} nesta conta` };
    const host = await hostFor(id, site, channel);
    if (!host || host.isDestroyed()) return { error: 'sem player para rodar' };
    const full = Object.assign({ channel, words: WORDS, clientId: TWITCH_CLIENT_ID }, c, args);
    try {
      return await withTimeout(host.webContents.executeJavaScript(`(${SCRIPTS[site]})(${JSON.stringify(full)})`), 30000);
    } catch (e) {
      return { error: 'o player não respondeu' };
    }
  }

  // Baú e resgate automático, em cada canal tocando. Com muitos canais ou players lentos um ciclo pode passar
  // de 2 min: o seguinte espera, para não resgatar duas vezes o mesmo bônus.
  let ticking = false;
  async function pointsTick() {
    if (ticking) return;
    ticking = true;
    try { await pointsRound(); } finally { ticking = false; }
  }
  async function pointsRound() {
    for (const [id, mine] of slots) {
      const acc = accounts().find((a) => a.id === id);
      const opts = config.livesFor(id);
      for (const site of SITES) {
        for (const slot of mine[site]) {
          if (!slot.win || !slot.channel || !logins.get(`${id}:${site}`)) continue;
          const key = `${id}:${site}:${slot.channel}`;
          const ps = pstate.get(key) || {};
          pstate.set(key, ps);
          const now = Date.now();
          const unlinked = linked.get(`${id}:${site}`) === false;
          const rd = redeemOf(id, site, slot.channel);
          if (!unlinked) warned.delete(`${id}:${site}`);
          else if (rd.on && !warned.has(`${id}:${site}`)) {
            warned.add(`${id}:${site}`);
            note(`${acc.name}: a ${site} não está vinculada no jogo; não resgato`);
            alert('livesStopped', id, `${acc.name}: resgate da ${site === 'twitch' ? 'Twitch' : 'Kick'} parado`, 'Vincule a conta do site dentro do jogo. O deck volta a resgatar sozinho.');
          }
          const auto = rd.on && !unlinked && !(ps.pausedUntil > now) && !(ps.retryAt > now) && bonusAllows(id, site, rd, now) ? REWARDS.findIndex((r) => r.key === rd.reward) : -1;
          const claim = site === 'twitch' && !!L().autoClaim && !(ps.claimRetryAt > now);
          // Depois de um resgate, lê o saldo em todo ciclo por um tempo, para perceber se os pontos voltaram.
          const watching = now - ps.redeemedAt < 10 * 60 * 1000;
          if (auto < 0 && !claim && !watching && points.has(key) && now - points.get(key).at < 10 * 60 * 1000) continue;
          const r = await runScript(id, site, slot.channel, { op: 'tick', claim, spendKind: auto >= 0 ? auto : null, pack: rd.pack, refund: ps.refunds ? refund.limit(ps, now) : null });
          points.set(key, { ...r, at: now });
          if (r.claimed) note(`${acc.name}: baú pego em ${slot.channel}`);
          if (r.claimError) { ps.claimRetryAt = now + RETRY_WAIT; note(`${acc.name}: o baú em ${slot.channel} não passou (${r.claimError}); tento em 30 min`); }
          const back = refund.observe(ps, r, now);
          if (back === 'refunded') note(`${acc.name}: os pontos de um resgate em ${slot.channel} parecem ter voltado`);
          if (back === 'paused') {
            note(`${acc.name}: os pontos voltaram duas vezes em ${slot.channel}; pauso o resgate neste canal por 30 min`);
            alert('livesStopped', id, `${acc.name}: resgate pausado em ${slot.channel}`, 'Os pontos voltaram duas vezes. Confira o vínculo da conta no jogo; o deck tenta de novo em 30 min.');
          }
          if (r.redeemed && rd.when === 'ending') {
            locks.set(`${id}:${site}:${rd.reward}`, { at: now, until: Number(bonusOf(id)?.[site]?.[boost.REWARD_TYPE[rd.reward]]) || 0 });
          }
          if (r.redeemed) { note(`${acc.name}: resgatou "${r.redeemed}" em ${slot.channel} (−${r.spent})`); }
          if (r.redeemError) { ps.retryAt = now + RETRY_WAIT; note(`${acc.name}: resgate recusado em ${slot.channel}: ${r.redeemError}; tento em 30 min`); }
        }
      }
    }
    pushState();
  }

  // ───────── extras: confere se estão no ar ─────────
  async function checkExtras() {
    lastCheck = Date.now();
    const tw = (L().extras.twitch || []).filter((c) => !officialList('twitch').some((s) => s.channel === c));
    if (tw.length) {
      try {
        const r = await net.fetch('https://gql.twitch.tv/gql', { method: 'POST', headers: { 'Client-Id': TWITCH_CLIENT_ID, 'Content-Type': 'application/json' },
          body: JSON.stringify({ query: 'query($l:[String!]){users(logins:$l){login stream{id}}}', variables: { l: tw } }) });
        const j = await r.json();
        const seen = new Set();
        for (const u of (j.data && j.data.users) || []) if (u) { seen.add(u.login); extrasLive.set(`twitch:${u.login}`, !!u.stream); }
        for (const c of tw) if (!seen.has(c)) extrasLive.set(`twitch:${c}`, false);
      } catch { /* sem rede: mantém */ }
    }
    const kk = (L().extras.kick || []).filter((c) => !officialList('kick').some((s) => s.channel === c));
    const first = accounts()[0];
    for (const c of kk) {
      try {
        const ses = first ? session.fromPartition(partitionOf(first.id)) : session.defaultSession;
        const r = await ses.fetch(`https://kick.com/api/v2/channels/${encodeURIComponent(c)}`, { headers: { Accept: 'application/json' } });
        const j = r.ok ? await r.json() : null;
        extrasLive.set(`kick:${c}`, !!(j && j.livestream));
      } catch { /* mantém */ }
    }
  }

  // ───────── para a interface ─────────
  // As vagas desta conta neste site: o que cada player escondido está tocando agora.
  function slotView(id, site) {
    const mine = slots.get(id);
    return (mine ? mine[site] : []).filter((s) => s.channel).map((s) => {
      const p = points.get(`${id}:${site}:${s.channel}`);
      return { channel: s.channel, why: s.why, playing: s.playing, reloads: s.reloads, points: p ? p.points : null };
    });
  }

  function summary(id) {
    if (!L().on) return null;
    if (pausedUntil > Date.now()) return { paused: pausedUntil };
    const out = {};
    for (const site of SITES) {
      const login = !!logins.get(`${id}:${site}`);
      out[site] = {
        login,
        wanted: !!config.livesFor(id).sites[site] && L().perSite[site] > 0,
        stopped: login && config.livesFor(id).sites[site] ? stoppedReason(id, site) : null,
        slots: slotView(id, site),
      };
    }
    return out;
  }

  async function central(id, refresh) {
    const out = { rewards: REWARDS.map((r) => r.label), sites: {} };
    for (const site of SITES) {
      const channels = allChannels(site).map((c) => {
        const o = officialList(site).find((s) => s.channel === c);
        return { channel: c, name: o ? o.name : null, live: o ? o.live && o.active : !!extrasLive.get(`${site}:${c}`) };
      });
      out.sites[site] = { login: !!logins.get(`${id}:${site}`), channels };
      if (refresh && logins.get(`${id}:${site}`)) {
        for (const ch of channels) {
          const r = await runScript(id, site, ch.channel, { op: 'read' });
          points.set(`${id}:${site}:${ch.channel}`, { ...r, at: Date.now() });
        }
      }
      for (const ch of channels) {
        const p = points.get(`${id}:${site}:${ch.channel}`);
        if (p) Object.assign(ch, { points: p.points, rewards: p.rewards || null, channelId: p.channelId, error: p.error || null, at: p.at });
      }
    }
    return out;
  }

  async function redeem(id, site, channel, kind, rewardId) {
    const p = points.get(`${id}:${site}:${channel}`);
    const reward = p && p.rewards && (p.rewards[kind] || []).find((r) => r.id === rewardId);
    if (!reward) return { error: 'atualize a central antes de resgatar' };
    const r = await runScript(id, site, channel, { op: 'redeem', channelId: p.channelId, reward });
    const acc = accounts().find((a) => a.id === id);
    note(r.redeemed ? `${acc.name}: resgatou "${reward.title}" em ${channel}` : `${acc.name}: resgate em ${channel} falhou: ${r.error}`);
    if (r.redeemed) {
      const after = await runScript(id, site, channel, { op: 'read' });
      points.set(`${id}:${site}:${channel}`, { ...after, at: Date.now() });
    }
    return r;
  }

  function getConfig() {
    const l = L();
    return {
      on: l.on, pausedUntil: pausedUntil > Date.now() ? pausedUntil : null, perSite: l.perSite, autoClaim: l.autoClaim, extras: l.extras,
      accounts: accounts().map((a) => ({ id: a.id, name: a.name, ...config.livesFor(a.id), stopped: { twitch: stoppedReason(a.id, 'twitch'), kick: stoppedReason(a.id, 'kick') },
        login: { twitch: !!logins.get(`${a.id}:twitch`), kick: !!logins.get(`${a.id}:kick`) },
        linked: { twitch: linked.get(`${a.id}:twitch`) ?? null, kick: linked.get(`${a.id}:kick`) ?? null },
        live: { twitch: slotView(a.id, 'twitch'), kick: slotView(a.id, 'kick') } })),
      official: { twitch: officialList('twitch'), kick: officialList('kick') },
      rewards: REWARDS,
      log: events.slice(-40),
    };
  }

  const parseChannels = (text) => [...new Set(String(text || '').split(/[\s,;]+/)
    .map((s) => s.trim().toLowerCase().replace(/^https?:\/\/(www\.)?(twitch\.tv|kick\.com)\//, '').replace(/^@/, '').replace(/\/.*$/, ''))
    .filter((s) => /^[a-z0-9_-]{2,40}$/.test(s)))];

  // Exceções do resgate: por plataforma ("twitch") ou por canal ("twitch:figg"); cada uma troca só o que trouxer.
  function cleanOver(over) {
    const out = {};
    for (const [k, v] of Object.entries(over && typeof over === 'object' ? over : {})) {
      if (!/^(twitch|kick)(:[a-z0-9_-]{2,40})?$/.test(k) || !v || typeof v !== 'object') continue;
      const o = {};
      if ('on' in v) o.on = !!v.on;
      if (REWARDS.some((r) => r.key === v.reward)) o.reward = v.reward;
      if (v.pack === 'min' || v.pack === 'max') o.pack = v.pack;
      if (v.when === 'ending' || v.when === 'always') o.when = v.when;
      out[k] = o;
    }
    return out;
  }

  function setConfig(c) {
    const l = L();
    if (!c || typeof c !== 'object') return;
    l.on = !!c.on;
    for (const site of SITES) l.perSite[site] = Math.max(0, Math.min(4, Math.trunc(Number(c.perSite && c.perSite[site]) || 0)));
    l.autoClaim = !!c.autoClaim;
    if (c.extras) for (const site of SITES) l.extras[site] = parseChannels(c.extras[site]);
    for (const a of c.accounts || []) {
      if (!accounts().find((x) => x.id === a.id)) continue;
      // Salvar a config desfaz as pausas.
      for (const [k, ps] of pstate) if (k.startsWith(`${a.id}:`)) { delete ps.pausedUntil; ps.refunds = 0; }
      const o = config.livesFor(a.id);
      o.sites.twitch = !!(a.sites && a.sites.twitch);
      o.sites.kick = !!(a.sites && a.sites.kick);
      for (const site of SITES) o.pinned[site] = ((a.pinned && a.pinned[site]) || []).slice(0, 4).map((x) => (x ? String(x).toLowerCase() : null));
      if (a.redeem) {
        o.redeem.on = !!a.redeem.on;
        o.redeem.reward = REWARDS.some((r) => r.key === a.redeem.reward) ? a.redeem.reward : 'xp';
        o.redeem.pack = a.redeem.pack === 'min' ? 'min' : 'max';
        o.redeem.when = a.redeem.when === 'ending' ? 'ending' : 'always';
        o.redeem.over = cleanOver(a.redeem.over);
      }
    }
    config.save();
    if (l.on) checkExtras().then(sync); else sync();
  }

  // Um quadro do player escondido (o que a conta está assistindo agora), em JPEG.
  async function snapshot(id, site, channel) {
    const slot = ((slots.get(id) || {})[site] || []).find((s) => s.channel === channel);
    if (!slot || !slot.win || slot.win.isDestroyed()) return null;
    try {
      const img = await slot.win.webContents.capturePage();
      if (img.isEmpty()) return null;
      return { at: Date.now(), url: 'data:image/jpeg;base64,' + img.resize({ width: 560 }).toJPEG(70).toString('base64') };
    } catch { return null; }
  }

  const action = (name, ...args) => {
    switch (name) {
      case 'getConfig': return getConfig();
      case 'setConfig': return setConfig(args[0]);
      case 'login': return openLogin(args[0], args[1]);
      case 'importSession': return importSession(args[0], args[1], args[2]);
      case 'central': return central(args[0], !!args[1]);
      case 'redeem': return redeem(args[0], args[1], args[2], args[3], args[4]);
      case 'snapshot': return snapshot(args[0], args[1], args[2]);
      case 'reload': return sync();
      case 'pause': return pause(Number(args[0]) || 0);
      default: return null;
    }
  };

  function shutdown() {
    for (const [, mine] of slots) for (const site of SITES) mine[site].forEach(closeSlot);
    for (const [, t] of tools) if (!t.win.isDestroyed()) t.win.destroy();
    for (const [, w] of loginWins) if (!w.isDestroyed()) w.destroy();
  }

  setInterval(() => { if (active()) watch(); }, WATCH_EVERY);
  setInterval(() => { if (active()) pointsTick(); }, POINTS_EVERY);
  setInterval(async () => {
    if (pausedUntil && Date.now() >= pausedUntil) pause(0);
    if (!active()) return;
    await refreshLogins();
    if (Date.now() - lastCheck > CHECK_EVERY) { await checkExtras(); sync(); }
  }, 15000);
  setInterval(() => {
    for (const [key, t] of tools) if (Date.now() - t.at > 3 * 60 * 1000) { if (!t.win.isDestroyed()) t.win.destroy(); tools.delete(key); }
  }, 30000);
  refreshLogins().then(pushState);

  return { prepareSession, onOfficial, onLinked, onBonus, sync, summary, action, shutdown, recycle, _debug: { slots, points, liveChannels, openPlayer, linked, pstate } };
}

function withTimeout(p, ms) {
  return Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);
}

module.exports = { create };
