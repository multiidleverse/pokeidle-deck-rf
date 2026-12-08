// Lives da Twitch e da Kick: players escondidos e mudos por conta (na partição da conta, então com o
// login dela), escolha dos canais pela lista oficial que o jogo manda, vigia de vídeo parado, baú,
// resgate automático, central de pontos e bloqueio de anúncios.
const { BrowserWindow, session, net } = require('electron');
const fs = require('fs');
const path = require('path');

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
const POINTS_EVERY = 2 * 60 * 1000;
const CHECK_EVERY = 2 * 60 * 1000;
const RETRY_WAIT = 30 * 60 * 1000;
const REFUND_WINDOW = 30 * 60 * 1000;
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
  const pstate = new Map(); // "id:site:canal" → { retryAt, claimRetryAt, redeemedAt, after, cost }
  const stopped = new Map(); // "id:site" → motivo (resgate automático parado)
  let lastCheck = 0;

  const L = () => config.data.lives;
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
    if (changed && L().on) sync();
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
    const on = L().on;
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

  // ───────── vigia: o vídeo anda? ─────────
  async function watch() {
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

  // Baú e resgate automático, em cada canal tocando.
  async function pointsTick() {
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
          const recent = ps.redeemedAt && now - ps.redeemedAt < REFUND_WINDOW;
          const refund = recent ? ps.after + Math.floor(ps.cost / 2) : null;
          const auto = opts.redeem.on && !stopped.has(`${id}:${site}`) && !(ps.retryAt > now) ? REWARDS.findIndex((r) => r.key === opts.redeem.reward) : -1;
          const claim = site === 'twitch' && !!L().autoClaim && !(ps.claimRetryAt > now);
          if (auto < 0 && !claim && points.has(key) && now - points.get(key).at < 10 * 60 * 1000) continue;
          const r = await runScript(id, site, slot.channel, { op: 'tick', claim, spendKind: auto >= 0 ? auto : null, pack: opts.redeem.pack, refund });
          points.set(key, { ...r, at: now });
          if (r.claimed) note(`${acc.name}: baú pego em ${slot.channel}`);
          if (r.claimError) { ps.claimRetryAt = now + RETRY_WAIT; note(`${acc.name}: o baú em ${slot.channel} não passou (${r.claimError}); tento em 30 min`); }
          if (refund != null && r.points != null && r.points >= refund && !stopped.has(`${id}:${site}`)) {
            stopped.set(`${id}:${site}`, 'os pontos do último resgate voltaram: vincule a conta do site no jogo e salve a config das lives de novo');
            note(`${acc.name}: os pontos do resgate em ${slot.channel} voltaram (${site} não vinculada no jogo?); parei de resgatar nesta conta`);
            alert('livesStopped', id, `${acc.name}: resgate da ${site === 'twitch' ? 'Twitch' : 'Kick'} parado`, 'Os pontos do último resgate voltaram. Vincule a conta do site no jogo e salve a config das lives de novo.');
          }
          if (r.redeemed) { Object.assign(ps, { redeemedAt: now, after: r.points - r.spent, cost: r.spent }); note(`${acc.name}: resgatou "${r.redeemed}" em ${slot.channel} (−${r.spent})`); }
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
  function summary(id) {
    if (!L().on) return null;
    const mine = slots.get(id);
    const out = {};
    for (const site of SITES) {
      out[site] = {
        login: !!logins.get(`${id}:${site}`),
        slots: (mine ? mine[site] : []).filter((s) => s.channel).map((s) => {
          const p = points.get(`${id}:${site}:${s.channel}`);
          return { channel: s.channel, why: s.why, playing: s.playing, reloads: s.reloads, points: p ? p.points : null };
        }),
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
      on: l.on, perSite: l.perSite, autoClaim: l.autoClaim, extras: l.extras,
      accounts: accounts().map((a) => ({ id: a.id, name: a.name, ...config.livesFor(a.id), stopped: { twitch: stopped.get(`${a.id}:twitch`) || null, kick: stopped.get(`${a.id}:kick`) || null },
        login: { twitch: !!logins.get(`${a.id}:twitch`), kick: !!logins.get(`${a.id}:kick`) } })),
      official: { twitch: officialList('twitch'), kick: officialList('kick') },
      rewards: REWARDS,
      log: events.slice(-40),
    };
  }

  const parseChannels = (text) => [...new Set(String(text || '').split(/[\s,;]+/)
    .map((s) => s.trim().toLowerCase().replace(/^https?:\/\/(www\.)?(twitch\.tv|kick\.com)\//, '').replace(/^@/, '').replace(/\/.*$/, ''))
    .filter((s) => /^[a-z0-9_-]{2,40}$/.test(s)))];

  function setConfig(c) {
    const l = L();
    if (!c || typeof c !== 'object') return;
    l.on = !!c.on;
    for (const site of SITES) l.perSite[site] = Math.max(0, Math.min(4, Math.trunc(Number(c.perSite && c.perSite[site]) || 0)));
    l.autoClaim = !!c.autoClaim;
    if (c.extras) for (const site of SITES) l.extras[site] = parseChannels(c.extras[site]);
    for (const a of c.accounts || []) {
      if (!accounts().find((x) => x.id === a.id)) continue;
      for (const site of SITES) stopped.delete(`${a.id}:${site}`);
      const o = config.livesFor(a.id);
      o.sites.twitch = !!(a.sites && a.sites.twitch);
      o.sites.kick = !!(a.sites && a.sites.kick);
      for (const site of SITES) o.pinned[site] = ((a.pinned && a.pinned[site]) || []).slice(0, 4).map((x) => (x ? String(x).toLowerCase() : null));
      if (a.redeem) {
        o.redeem.on = !!a.redeem.on;
        o.redeem.reward = REWARDS.some((r) => r.key === a.redeem.reward) ? a.redeem.reward : 'xp';
        o.redeem.pack = a.redeem.pack === 'min' ? 'min' : 'max';
      }
    }
    config.save();
    if (l.on) checkExtras().then(sync); else sync();
  }

  const action = (name, ...args) => {
    switch (name) {
      case 'getConfig': return getConfig();
      case 'setConfig': return setConfig(args[0]);
      case 'login': return openLogin(args[0], args[1]);
      case 'importSession': return importSession(args[0], args[1], args[2]);
      case 'central': return central(args[0], !!args[1]);
      case 'redeem': return redeem(args[0], args[1], args[2], args[3], args[4]);
      case 'reload': return sync();
      default: return null;
    }
  };

  function shutdown() {
    for (const [, mine] of slots) for (const site of SITES) mine[site].forEach(closeSlot);
    for (const [, t] of tools) if (!t.win.isDestroyed()) t.win.destroy();
    for (const [, w] of loginWins) if (!w.isDestroyed()) w.destroy();
  }

  setInterval(() => { if (L().on) watch(); }, WATCH_EVERY);
  setInterval(() => { if (L().on) pointsTick(); }, POINTS_EVERY);
  setInterval(async () => {
    if (!L().on) return;
    await refreshLogins();
    if (Date.now() - lastCheck > CHECK_EVERY) { await checkExtras(); sync(); }
  }, 15000);
  setInterval(() => {
    for (const [key, t] of tools) if (Date.now() - t.at > 3 * 60 * 1000) { if (!t.win.isDestroyed()) t.win.destroy(); tools.delete(key); }
  }, 30000);
  refreshLogins().then(pushState);

  return { prepareSession, onOfficial, sync, summary, action, shutdown, _debug: { slots, points, liveChannels, openPlayer, stopped, pstate } };
}

function withTimeout(p, ms) {
  return Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);
}

module.exports = { create };
