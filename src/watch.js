// Vigia das contas, a partir do relatório de 1 s de cada página do jogo:
// - ganhos por conta (sessão do app e dia), com histórico diário em history.json;
// - avisos do Windows (shiny, tela de login, queda, piso de ouro, lives, Prey), só em mudanças;
// - reconexão: recarrega a página que ficou sem conexão, com espera crescente.
//   Nunca recarrega na tela de login, nem quando o jogo diz que a sessão foi aberta em outro lugar (4001)
//   ou recusou a conta (4003): nesses casos só avisa.
const fs = require('fs');
const path = require('path');

const FIELDS = ['kills', 'bosses', 'xp', 'xpPk', 'gold', 'caps', 'shinySeen', 'shinies', 'spent', 'rare'];
// Tempos (o autoteste usa os curtos, com DECK_FAST).
const TIMES = {
  normal: { idleUnit: 60 * 1000, down: 90 * 1000, backoff: [0, 3, 5, 10, 15, 30].map((m) => m * 60 * 1000), stable: 5 * 60 * 1000, login: 30 * 1000, prey: 2 * 60 * 1000 },
  fast: { idleUnit: 1000, down: 8000, backoff: [0, 10000, 20000], stable: 20000, login: 2000, prey: 2000 },
};
const KEEP_DAYS = 120;
const THROTTLE = { floor: 30 * 60 * 1000, stock: 30 * 60 * 1000, default: 10 * 60 * 1000, shiny: 0, shinySeen: 0, rare: 0, market: 0 };

const zero = () => Object.fromEntries([...FIELDS, 'ms'].map((k) => [k, 0]));
const dayKey = (t) => new Date(t).toLocaleDateString('sv-SE'); // AAAA-MM-DD no fuso do PC

function create({ config, dataDir, views, accounts, nameOf, notify, reload, forward = () => {}, fast = false, now = () => Date.now() }) {
  const { down: DOWN_AFTER, backoff: BACKOFF, stable: STABLE, login: LOGIN_AFTER, prey: PREY_AFTER, idleUnit: IDLE_UNIT } = fast ? TIMES.fast : TIMES.normal;
  const file = path.join(dataDir, 'history.json');
  let hist = { days: {}, preyAlerted: {} };
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (raw && typeof raw.days === 'object') hist = { days: raw.days, preyAlerted: raw.preyAlerted || {}, rare: raw.rare || {} };
  } catch { /* primeira vez */ }
  let dirty = false;
  const rareDay = () => { const d = dayKey(now()); if (!hist.rare) hist.rare = {}; if (!hist.rare[d]) hist.rare[d] = {}; return hist.rare[d]; };
  const session = new Map(); // id → totais desde que o app abriu
  const st = new Map(); // id → estado da vigia
  const recent = []; // últimos avisos, para o painel
  const lastAlert = new Map();

  const A = () => config.data.alerts;
  const S = (id) => {
    if (!st.has(id)) st.set(id, { page: null, last: null, lastAt: 0, downSince: null, upSince: null, tries: 0, nextReloadAt: 0,
      loginSince: null, loginAlerted: false, closedAlerted: false, downAlerted: false, floor: false });
    return st.get(id);
  };

  function alert(kind, id, title, body) {
    const t = now();
    const key = `${kind}:${id || ''}`;
    const wait = THROTTLE[kind] ?? THROTTLE.default;
    if (wait && lastAlert.has(key) && t - lastAlert.get(key) < wait) return false;
    lastAlert.set(key, t);
    recent.push({ at: t, kind, account: id ? nameOf(id) : null, title, body });
    if (recent.length > 60) recent.shift();
    if (A()[kind] === false) return false;
    try { notify(title, body, id); } catch { /* sem notificação neste sistema */ }
    if (kind !== 'update') forward(title, body);
    return true;
  }

  function addGains(id, delta, ms, t) {
    if (!session.has(id)) session.set(id, zero());
    const day = dayKey(t);
    const days = hist.days;
    if (!days[day]) days[day] = {};
    if (!days[day][id]) days[day][id] = zero();
    for (const tot of [session.get(id), days[day][id]]) {
      for (const k of FIELDS) tot[k] += delta[k] || 0;
      tot.ms += ms;
    }
    dirty = true;
  }

  function onReport(id, r) {
    const s = S(id);
    const t = now();
    // ganhos: o contador da página zera a cada recarga (PAGE nova ou contador menor = começo de novo)
    if (r.gains && typeof r.gains === 'object') {
      const cur = Object.fromEntries(FIELDS.map((k) => [k, Math.max(0, Number(r.gains[k]) || 0)]));
      const reset = r.gains.page !== s.page || !s.last || FIELDS.some((k) => cur[k] < s.last[k]);
      const base = reset ? zero() : s.last;
      const delta = Object.fromEntries(FIELDS.map((k) => [k, cur[k] - base[k]]));
      const ms = r.connected && s.lastAt ? Math.min(5000, Math.max(0, t - s.lastAt)) : 0;
      if (ms || FIELDS.some((k) => delta[k])) addGains(id, delta, ms, t);
      s.page = r.gains.page;
      s.last = cur;
    }
    s.lastAt = t;

    if (r.connected) {
      if (!s.upSince) s.upSince = t;
      if (s.tries && t - s.upSince > STABLE) s.tries = 0;
      Object.assign(s, { downSince: null, closedAlerted: false, downAlerted: false });
      if (!r.login) s.loginAlerted = false;
    } else {
      s.upSince = null;
      if (!s.downSince) s.downSince = t;
    }

    // tela de login: a sessão expirou ou saiu; recarregar não resolve
    if (r.login) {
      if (!s.loginSince) s.loginSince = t;
      if (!s.loginAlerted && t - s.loginSince >= LOGIN_AFTER) {
        s.loginAlerted = true;
        alert('login', id, `${nameOf(id)} está na tela de login`, 'A sessão desta conta saiu. Entre de novo ou use 🔑 Importar sessão.');
      }
    } else s.loginSince = null;

    // o jogo fechou a conexão de propósito: não reconectar
    const code = r.closed && Number(r.closed.code);
    if (!r.connected && (code === 4001 || code === 4003) && !s.closedAlerted) {
      s.closedAlerted = true;
      alert('down', id, `${nameOf(id)} foi desconectada`, code === 4001
        ? 'A conta foi aberta em outro lugar (outro navegador ou aparelho). Não reconectei para não brigar com ela.'
        : 'O jogo recusou a conexão desta conta. Não reconectei.');
    }

    // piso de ouro da recompra
    const floor = !!(r.restock && r.restock.on && r.restock.floor);
    if (floor && !s.floor) {
      alert('floor', id, `${nameOf(id)}: recompra parada no piso de ouro`,
        (r.restock.log || []).slice(-1)[0]?.replace(/^\S+\s/, '') || 'O ouro chegou no piso configurado.');
    }
    s.floor = floor;

    // Prey: lembra uma vez por dia (do jogo) e por conta. Sem "prey" no estado = nada rolado hoje (como o jogo lê).
    const p = r.prey;
    if (r.connected && p && p.done < p.total && s.upSince && t - s.upSince >= PREY_AFTER && hist.preyAlerted[id] !== p.day) {
      hist.preyAlerted[id] = p.day;
      dirty = true;
      const left = p.total - p.done;
      alert('prey', id, `Prey: ${nameOf(id)}`, `${left === 1 ? 'Falta rolar 1 cartela' : `Faltam rolar ${left} cartelas`} hoje (rolagem grátis do dia).`);
    }
    s.prey = p ? { done: p.done, total: p.total } : null;

    // hunt parada: conectada, já abateu nesta página e nada há N min (time morto, preso no Centro, sem bola...)
    const idle = config.data.idle;
    const limit = Math.max(1, Number(idle.minutes) || 5) * IDLE_UNIT;
    if (r.connected && Number(r.idleFor) >= limit) {
      if (!s.idleAlerted) {
        s.idleAlerted = true;
        alert('idle', id, `${nameOf(id)}: hunt parada`, `Nenhum abate há ${Math.round(r.idleFor / 60000) || 1} min.${idle.reload ? ' Recarreguei a conta.' : ' Confira o time, o Centro e as pokébolas.'}`);
        if (idle.reload) reload(id, 'hunt parada');
      }
    } else if (Number(r.idleFor) < limit) s.idleAlerted = false;

    // estoque baixo (só tipos sem recompra ligada)
    const low = Array.isArray(r.low) ? r.low.slice(0, 3).map(String) : [];
    if (low.length && !s.low) alert('stock', id, `${nameOf(id)}: estoque baixo`, `${low.join(', ')} (abaixo do mínimo da recompra, que está desligada).`);
    s.low = low.length > 0;
  }

  function onEvent(id, e) {
    if (!e || typeof e !== 'object') return;
    const name = typeof e.name === 'string' ? e.name.slice(0, 40) : '';
    const fmt = (v) => Math.round(Number(v) || 0).toLocaleString('pt-BR');
    if (e.kind === 'rare' && name) {
      const q = Math.max(1, Math.trunc(Number(e.qty) || 1));
      const day = rareDay();
      if (!day[id]) day[id] = {};
      day[id][name] = (day[id][name] || 0) + q;
      dirty = true;
      alert('rare', id, `💎 Drop raro em ${nameOf(id)}`, `${name}${q > 1 ? ` ×${q}` : ''}`);
    }
    if (e.kind === 'market' && name) {
      const coin = /diam/i.test(String(e.coin)) ? 'diamantes' : 'ouro';
      alert('market', id, `★ Preço de favorito no Market (${nameOf(id)})`, `${name}: ${e.old != null ? `${fmt(e.old)} → ` : ''}${fmt(e.price)} ${coin}`);
    }
    if (e.kind === 'shinySeen') alert('shinySeen', id, `✨ Shiny à vista em ${nameOf(id)}`, name ? `${name} apareceu.` : 'Um shiny apareceu.');
    if (e.kind === 'shiny') {
      const lvl = Number(e.level) > 0 ? ` (nível ${Math.trunc(e.level)})` : '';
      alert('shiny', id, `✨ Shiny capturado em ${nameOf(id)}!`, `${name || 'Pokémon shiny'}${lvl}`);
    }
  }

  // A cada 5 s: reconexão (inclui a página que parou de mandar relatório) e gravação do histórico.
  function tick() {
    const t = now();
    for (const a of accounts()) {
      const v = views.get(a.id);
      if (!v) { st.delete(a.id); continue; }
      const s = S(a.id);
      const r = v.report;
      const silent = t - Math.max(v.lastReport || 0, v.started) > DOWN_AFTER;
      const fresh = r && t - v.lastReport < 5000;
      if (fresh && (r.connected || r.login)) continue;
      const code = fresh && r.closed && Number(r.closed.code);
      if (code === 4001 || code === 4003) continue;
      const since = silent ? Math.max(v.lastReport || 0, v.started) : s.downSince;
      if (!since || t - since < DOWN_AFTER || t < s.nextReloadAt) continue;
      if (config.data.reconnect === false) continue;
      s.tries++;
      s.nextReloadAt = t + DOWN_AFTER + BACKOFF[Math.min(s.tries, BACKOFF.length - 1)];
      s.downSince = t;
      if (!s.downAlerted) {
        s.downAlerted = true;
        alert('down', a.id, `${a.name} perdeu a conexão`, 'Recarreguei a conta; se continuar sem conexão, tento de novo com espera maior.');
      }
      reload(a.id, `sem conexão há ${Math.round((t - since) / 1000)} s (tentativa ${s.tries})`);
    }
    if (dirty) flush();
  }

  function flush() {
    if (!dirty) return;
    const days = Object.keys(hist.days).sort();
    for (const d of days.slice(0, Math.max(0, days.length - KEEP_DAYS))) { delete hist.days[d]; if (hist.rare) delete hist.rare[d]; }
    try {
      const tmp = file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(hist));
      fs.renameSync(tmp, file);
      dirty = false;
    } catch { /* tenta no próximo ciclo */ }
  }

  const rate = (v, ms) => (ms >= 60000 ? (v * 3600000) / ms : null);
  // Resumo curto para o cabeçalho da célula (arredondado para não redesenhar a toda hora).
  function brief(id) {
    const s = session.get(id);
    const w = st.get(id);
    const round2 = (v) => { if (v == null || !v) return v; const p = 10 ** Math.max(0, Math.floor(Math.log10(Math.abs(v))) - 1); return Math.round(v / p) * p; };
    return {
      goldH: s ? round2(rate(s.gold, s.ms)) : null,
      netH: s ? round2(rate(s.gold - s.spent, s.ms)) : null,
      xpH: s ? round2(rate(s.xp, s.ms)) : null,
      caps: s ? s.caps : 0, shinies: s ? s.shinies : 0, shinySeen: s ? s.shinySeen : 0,
      prey: w ? w.prey || null : null,
      reconnecting: !!(w && w.tries),
      idle: !!(w && w.idleAlerted),
      low: !!(w && w.low),
    };
  }

  function report() {
    const t = now();
    const today = dayKey(t);
    const days = Object.keys(hist.days).sort().reverse().slice(0, 30);
    const withRates = (tot) => (tot ? { ...tot, net: tot.gold - (tot.spent || 0), goldH: rate(tot.gold, tot.ms), netH: rate(tot.gold - (tot.spent || 0), tot.ms), xpH: rate(tot.xp, tot.ms) } : null);
    const rareOf = (d) => (hist.rare && hist.rare[d]) || {};
    return {
      today,
      accounts: accounts().map((a) => ({ id: a.id, name: a.name, session: withRates(session.get(a.id)), today: withRates(hist.days[today] && hist.days[today][a.id]) })),
      days: days.map((d) => ({ day: d, accounts: Object.entries(hist.days[d]).map(([id, tot]) => ({ id, name: nameOf(id), ...withRates(tot), rareItems: rareOf(d)[id] || {} })) })),
      todayRare: rareOf(today),
      recent: recent.slice().reverse(),
    };
  }

  // Backup: o histórico como está e a volta dele (dia e conta que já existem não são trocados).
  const history = () => ({ days: hist.days, rare: hist.rare || {} });
  function importHistory(h) {
    for (const key of ['days', 'rare']) {
      for (const [day, byId] of Object.entries((h && h[key]) || {})) {
        if (!/^\d{4}-\d\d-\d\d$/.test(day) || !byId || typeof byId !== 'object') continue;
        if (!hist[key]) hist[key] = {};
        hist[key][day] = { ...byId, ...hist[key][day] };
        dirty = true;
      }
    }
    flush();
  }

  return { onReport, onEvent, tick, flush, alert, brief, report, history, importHistory, _debug: { st, session, hist } };
}

module.exports = { create, dayKey };
