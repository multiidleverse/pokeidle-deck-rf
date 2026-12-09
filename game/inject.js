// Roda no mundo principal da página do PokeIdle, antes dos scripts do jogo.
// Acompanha o socket do jogo (welcome + deltas de estado), manda o relatório ao deck, avisa os cliques
// reais (para o eco) e troca o "reduzir movimento". A recompra automática é do MultiIdleVerse Premium: o
// módulo fechado chega por `premiumFactory` (ou depois, por `__deckGame.loadPremium`) e usa a `api` abaixo.
// Recebe `bridge` (funções do preload), `boot` (config inicial) e `premiumFactory` (ou null).
(function deckGame(bridge, boot, premiumFactory) {
  if (window.top !== window || window.__deckGame) return;

  // ───────────────────────── estado da conta pelo socket ─────────────────────────
  const KEYS = ['gold', 'balls', 'items', 'automation', 'activeId', 'nick', 'twitch', 'kick', 'huntSlug', 'noCentro', 'torre'];
  const READ = new Set(['welcome', 'estado', 'batalha', 'erro', 'mercado.favPreco']);
  // Drops raros, como o jogo conta na sessão de hunt (sessao-hunt.mjs).
  const RARE = [[70000, 'Boss Token'], [70011, 'Key Fragment'], [70012, 'Shiny Stone Fragment'], [70013, 'Bicycle Fragment'],
    [70018, 'Sacrifice Bone'], [70014, 'Mega Stone Fragment'], [70015, 'Mega Shiny Stone Fragment'], [59194, 'TM Disk Piece'],
    [40530, 'AoE TM Disk Piece'], [70090, 'Mystic Ticket'], [70095, 'Safari Ticket'], [70017, 'Shiny Egg Fragment']];
  // Eventos de batalha que interessam (o resto, como ataque e dano, nem é lido).
  const BATTLE = /"k":"(compra|morte|bossMorto|bola|capturado|spawn|fugiu|cura|revive)"/;
  const GOLDEN = 70070; // cura por % do HP: regra própria

  let ws = null;
  let acc = null;
  let hpById = new Map();
  let ballCatalog = [];
  let extraItems = [];
  let itemList = null;
  let itemListRetry = 0;
  const paidPrice = new Map();
  const log = [];
  const shown = new Set();
  let cfg = null;
  let premium = null; // ganchos do módulo premium: { tick, onBought, onRefused, reset, paused }
  // Ganhos desde que a página abriu (o deck soma por conta e por dia). PAGE muda a cada recarga.
  const PAGE = Math.random().toString(36).slice(2);
  const gains = { kills: 0, bosses: 0, xp: 0, xpPk: 0, gold: 0, caps: 0, shinySeen: 0, shinies: 0, spent: 0, rare: 0 };
  const rareGot = {}; // nome → quantidade desde que a página abriu
  let lastKillAt = Date.now();
  let hunted = false; // abateu algo nesta página
  let shinySeenAt = 0;
  let closed = null; // { code, at } quando o socket do jogo caiu
  const kinds = {}; // diagnóstico: campos vistos em cada tipo de evento

  const n = (v) => Number(v) || 0;
  const fmt = (v) => Math.round(v).toLocaleString('pt-BR');
  function note(text) {
    log.push(`${new Date().toLocaleTimeString('pt-BR')} ${text}`);
    if (log.length > 50) log.shift();
  }
  function noteOnce(key, text) {
    if (shown.has(key)) return;
    shown.add(key);
    note(text);
  }

  const NativeWS = window.WebSocket;
  window.WebSocket = new Proxy(NativeWS, {
    construct(target, args, newTarget) {
      const sock = Reflect.construct(target, args, newTarget);
      try {
        if (new URL(String(args[0]), location.href).host === location.host) follow(sock);
      } catch { /* url estranha: não é o do jogo */ }
      return sock;
    },
  });

  function follow(sock) {
    ws = sock;
    acc = null;
    if (premium) premium.reset('socket');
    sock.addEventListener('message', (ev) => { if (sock === ws) onMessage(ev.data); });
    sock.addEventListener('close', (ev) => { if (sock === ws) closed = { code: ev.code, at: Date.now() }; });
  }

  function onMessage(raw) {
    if (typeof raw !== 'string') return;
    const m0 = /^\{"t":"([^"]*)"/.exec(raw);
    if (m0 && (!READ.has(m0[1]) || (m0[1] === 'batalha' && !BATTLE.test(raw)))) return;
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    switch (m.t) {
      case 'welcome':
        ballCatalog = Array.isArray(m.catalogoBolas) ? m.catalogoBolas : [];
        extraItems = Array.isArray(m.itensNossos) ? m.itensNossos : [];
        closed = null;
        applyState(m.estado, true);
        fetchItems();
        break;
      case 'estado': applyState(m.estado, false); break;
      case 'batalha': for (const e of m.ev || []) if (e && typeof e === 'object') onBattle(e); break;
      case 'erro': if (premium) premium.onRefused(m); break;
      case 'mercado.favPreco': onFavPrice(m); break;
    }
  }

  function applyState(st, full) {
    if (!st || typeof st !== 'object') return;
    if (full || st.cheio || !acc) { acc = {}; hpById = new Map(); }
    for (const k of KEYS) if (k in st) acc[k] = st[k];
    if (Array.isArray(st.pokemons)) hpById = new Map(st.pokemons.map((p) => [p.id, p.maxHp]));
    for (const p of st.pkMud || []) hpById.set(p.id, p.maxHp);
    for (const id of st.pkFora || []) hpById.delete(id);
  }

  function fetchItems() {
    if (itemList || Date.now() < itemListRetry) return;
    itemListRetry = Date.now() + 30000;
    fetch('/assets/items.json', { cache: 'no-store' })
      .then((r) => r.json())
      .then((j) => { itemList = (j.items || []).filter((i) => i.category === 'heal' || i.category === 'revive'); })
      .catch(() => noteOnce('items', 'não li a lista de itens do jogo; tento de novo em 30 s'));
  }

  // ───────────────────────── catálogo e escolha ─────────────────────────
  const toItem = (i) => ({ id: i.id, name: i.name, price: paidPrice.get(i.id) ?? i.npcPrice, heal: n(i.healAmount), healPct: n(i.healPct) });
  function sold(category) {
    const map = new Map();
    for (const i of [...(itemList || []), ...extraItems]) {
      if (!i || i.category !== category || !(i.npcPrice > 0) || i.id === GOLDEN) continue;
      map.set(i.id, toItem(i));
    }
    return [...map.values()].sort((a, b) => a.price - b.price);
  }
  function goldenItem() {
    const i = [...(itemList || []), ...extraItems].find((x) => x && x.id === GOLDEN && x.npcPrice > 0);
    return i ? toItem(i) : null;
  }
  const owned = (it) => n(acc && acc.items && acc.items[it.id]);
  const sumOwned = (list) => list.reduce((s, it) => s + owned(it), 0);
  const goldenPicked = () => !!(cfg && cfg.potions.id === GOLDEN);

  // Ouro por HP curado de fato no pokémon ativo (o jogo usa poção abaixo do limiar de HP).
  function scorePotions(list) {
    const hp = hpById.get(acc && acc.activeId);
    if (!(hp > 0)) return null;
    const limiar = Math.min(1, Math.max(0.1, n(acc.automation && acc.automation.hpLimiar) || 0.3));
    const room = Math.max(0.1, 1 - limiar) * hp;
    for (const p of list) {
      p.useful = Math.min(p.healPct > 0 ? p.healPct * hp : p.heal, room);
      p.cost = p.useful > 0 ? p.price / p.useful : Infinity;
    }
    return { hp, limiar };
  }
  function choosePotion(list) {
    if (goldenPicked()) return goldenItem();
    if (cfg && cfg.potions.id > 0) return list.find((p) => p.id === cfg.potions.id) || null;
    if (!scorePotions(list)) return null;
    return list.filter((p) => p.cost < Infinity).sort((a, b) => a.cost - b.cost || b.useful - a.useful)[0] || null;
  }

  // Conta como o próprio jogo conta a sessão de hunt (sessao-hunt.mjs).
  function onBattle(e) {
    if (!kinds[e.k] && Object.keys(kinds).length < 20) kinds[e.k] = [];
    if (kinds[e.k]) for (const k of Object.keys(e)) if (!kinds[e.k].includes(k) && kinds[e.k].length < 30) kinds[e.k].push(k);
    switch (e.k) {
      case 'compra': if (premium) premium.onBought(e); break;
      case 'morte':
        if (e.quem !== 'selvagem') break;
        gains.kills++;
        lastKillAt = Date.now();
        hunted = true;
        countDrops(e.drops);
        gains.xp += n(e.xpTreinador ?? e.xp);
        gains.xpPk += n(e.xpPokemon ?? e.xp);
        gains.gold += n(e.ouro);
        break;
      case 'bossMorto':
        gains.bosses++;
        lastKillAt = Date.now();
        countDrops(e.drops);
        gains.xp += n(e.xpTreinador ?? e.xp);
        gains.xpPk += n(e.xpPokemon ?? e.xp);
        gains.gold += n(e.valor);
        break;
      case 'cura': case 'revive': {
        const it = [...(itemList || []), ...extraItems].find((x) => x && x.id === n(e.itemId));
        if (it) gains.spent += paidPrice.get(it.id) ?? n(it.npcPrice);
        break;
      }
      case 'spawn':
      case 'bola':
        if (e.k === 'bola') {
          const b = ballCatalog.find((x) => x.id === n(e.ballId));
          if (b) gains.spent += paidPrice.get(`ball${b.id}`) ?? n(b.priceGold);
        }
        if (e.shiny) {
          // Cada pokébola jogada no mesmo shiny repete a marca: conta uma vez.
          const now = Date.now();
          if (now - shinySeenAt > 60000) { gains.shinySeen++; bridge.event({ kind: 'shinySeen', name: e.nome || null }); }
          shinySeenAt = now;
        }
        break;
      case 'capturado':
        gains.caps++;
        if (e.pokemon && e.pokemon.shiny) {
          gains.shinies++;
          bridge.event({ kind: 'shiny', name: e.pokemon.nome || null, level: n(e.pokemon.level) || null });
        }
        break;
    }
  }

  function countDrops(drops) {
    if (!Array.isArray(drops)) return;
    for (const d of drops) {
      const r = d && RARE.find(([id, name]) => d.itemId === id || d.nome === name);
      if (!r) continue;
      const q = n(d.qtd) || 1;
      gains.rare += q;
      rareGot[r[1]] = (rareGot[r[1]] || 0) + q;
      bridge.event({ kind: 'rare', name: r[1], qty: q });
    }
  }

  // Aviso de preço de favorito do Market (o jogo mostra no canto; o deck repassa ao Windows).
  function onFavPrice(m) {
    for (const a of (Array.isArray(m.avisos) ? m.avisos : []).slice(0, 5)) {
      const ad = a && a.anuncio;
      if (!ad || !ad.ficha || !Number.isFinite(Number(ad.preco))) continue;
      bridge.event({ kind: 'market', name: `${ad.ficha.nome || ''}${ad.ficha.shiny ? ' ✨' : ''}`, price: Number(ad.preco), coin: String(ad.moeda || ''),
        old: a.de && Number.isFinite(Number(a.de.preco)) ? Number(a.de.preco) : null });
    }
  }

  // Estoque baixo com a recompra desligada (para aquele tipo): usa o "abaixo de" da regra.
  function lowStock() {
    if (!cfg || !acc) return [];
    const out = [];
    const check = (kind, have, label) => {
      const r = cfg[kind];
      if ((premium && cfg.on && r.on) || !(r.below > 0)) return;
      if (have < r.below) out.push(`${label} ${fmt(have)}`);
    };
    check('potions', sumOwned(sold('heal')), 'poções');
    check('revives', sumOwned(sold('revive')), 'revives');
    if (cfg.balls.id > 0) check('balls', n(acc.balls && acc.balls[cfg.balls.id]), 'pokébolas');
    return out;
  }

  // Prey: como o jogo, uma cartela liberada e sem bônus no dia (que vira às 18 h de Brasília) é rolagem grátis.
  function preyStatus() {
    const a = acc && acc.automation;
    if (!a || typeof a !== 'object') return null;
    const day = new Date(Date.now() + 3 * 3600000).toISOString().slice(0, 10);
    const total = n(a.preyCartela2) > 0 ? 2 : 1;
    const list = a.prey && a.prey.dia === day && Array.isArray(a.prey.cartelas) ? a.prey.cartelas : [];
    let done = 0;
    for (let i = 0; i < total; i++) if (list[i] && list[i].bonus) done++;
    return { day, total, done, seen: 'prey' in a };
  }

  const readRule = (r) => ({
    on: !!(r && r.on), id: Math.trunc(n(r && r.id)),
    keep: Math.max(0, Math.trunc(n(r && r.keep))), below: Math.max(0, Math.trunc(n(r && r.below))),
  });
  function configure(c) {
    if (!c || typeof c !== 'object') return false;
    if (!!c.on !== !!(cfg && cfg.on)) note(c.on ? 'recompra ligada' : 'recompra desligada');
    cfg = { on: !!c.on, potions: readRule(c.potions), revives: readRule(c.revives), balls: readRule(c.balls),
      potionFirst: !!c.potionFirst, goldFloor: Math.max(0, n(c.goldFloor)) };
    shown.clear();
    if (premium) premium.reset('config');
    return true;
  }

  function summary() {
    const connected = !!(ws && ws.readyState === 1 && acc);
    const s = { on: !!(cfg && cfg.on), premium: !!premium, connected, log: log.slice(-30) };
    if (!acc) return s;
    const potions = sold('heal');
    const fit = scorePotions(potions);
    const potion = choosePotion(potions);
    return Object.assign(s, {
      nick: acc.nick || null,
      gold: n(acc.gold),
      balls: ballCatalog.filter((b) => b.compravel && b.priceGold > 0)
        .map((b) => ({ id: b.id, name: b.nome, price: paidPrice.get(`ball${b.id}`) ?? b.priceGold, have: n(acc.balls && acc.balls[b.id]) })),
      revives: sold('revive').map((r) => ({ id: r.id, name: r.name, price: r.price, have: owned(r) })),
      potions: [...potions, goldenItem()].filter(Boolean).map((p) => ({
        id: p.id, name: p.name, price: p.price, have: owned(p), golden: p.id === GOLDEN,
        heal: p.healPct > 0 && fit ? Math.round(p.healPct * fit.hp) : p.heal,
        cost: fit && Number.isFinite(p.cost) ? p.cost : null,
      })),
      potionId: potion ? potion.id : null,
      maxHp: fit ? fit.hp : null,
      paused: !!(premium && premium.paused()),
      floor: [...shown].some((k) => k.startsWith('gold:')),
    });
  }

  // Lista de streamers oficiais que o próprio jogo manda (painel de bônus).
  function official() {
    if (!acc) return null;
    const list = (site, key) => {
      const all = acc[site] && acc[site].oficiais;
      return Array.isArray(all) ? all.map((o) => ({ channel: String((o && o[key]) || '').trim().toLowerCase(),
        name: (o && o.nome) || null, live: !!(o && o.aoVivo), active: !!(o && o.ativo), viewers: n(o && o.espectadores) }))
        .filter((o) => o.channel) : null;
    };
    return { twitch: list('twitch', 'login'), kick: list('kick', 'slug') };
  }

  // A conta do jogo está ligada à Twitch/Kick? Mesma regra do painel do jogo; null = o jogo não disse.
  function linked() {
    if (!acc) return null;
    const one = (s) => (s && ('vinculado' in s || 'login' in s) ? !!(s.vinculado ?? !!s.login) : null);
    return { twitch: one(acc.twitch), kick: one(acc.kick) };
  }

  // Até quando vale cada bônus das lives (por site); null = o jogo não informou.
  function bonuses() {
    if (!acc) return null;
    const one = (s) => (s && typeof s === 'object'
      ? { xp: Number(s.bonus?.xp) || 0, captura: Number(s.bonus?.captura) || 0, shiny: Number(s.bonus?.shiny) || 0 } : null);
    return { twitch: one(acc.twitch), kick: one(acc.kick) };
  }

  // ───────────────────────── menos animações ─────────────────────────
  const RM_REDUCE = /prefers-reduced-motion\s*:\s*reduce/;
  const RM_NOPREF = /prefers-reduced-motion\s*:\s*no-preference/;
  let reduceMotion = !!(boot && boot.reduceMotion);
  const mediaOriginal = new WeakMap();
  const nativeMatch = window.matchMedia.bind(window);
  window.matchMedia = function matchMedia(q) {
    const list = nativeMatch(q);
    const t = String(q);
    const isReduce = RM_REDUCE.test(t);
    if (!isReduce && !RM_NOPREF.test(t)) return list;
    return new Proxy(list, {
      get(target, prop) {
        if (prop === 'matches') return isReduce ? reduceMotion || target.matches : !reduceMotion && target.matches;
        const v = Reflect.get(target, prop, target);
        return typeof v === 'function' ? v.bind(target) : v;
      },
    });
  };
  function rewriteRules(rules) {
    for (const rule of rules) {
      if (rule instanceof CSSMediaRule) {
        const text = mediaOriginal.has(rule) ? mediaOriginal.get(rule) : rule.media.mediaText;
        if (RM_REDUCE.test(text) || RM_NOPREF.test(text)) {
          mediaOriginal.set(rule, text);
          const wanted = reduceMotion ? (RM_REDUCE.test(text) ? 'all' : 'not all') : text;
          if (rule.media.mediaText !== wanted) rule.media.mediaText = wanted;
        }
      }
      if (rule.cssRules) rewriteRules(rule.cssRules);
    }
  }
  function applyMotion() {
    for (const sheet of document.styleSheets) {
      let rules;
      try { rules = sheet.cssRules; } catch { continue; }
      rewriteRules(rules);
    }
  }
  document.addEventListener('load', (e) => {
    if (e.target instanceof HTMLLinkElement || e.target instanceof HTMLStyleElement) applyMotion();
  }, true);
  document.addEventListener('DOMContentLoaded', applyMotion);
  addEventListener('load', applyMotion);

  // ───────────────────────── ULTRA (modo economia do próprio jogo) ─────────────────────────
  // As Configurações do jogo são montadas depois do clique em #btn-config: espera o interruptor aparecer
  // e, se a janela sobrar aberta (o jogo só a fecha sozinho quando liga), fecha.
  let ultraBusy = false;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  async function setUltra(on) {
    const isOn = () => document.documentElement.classList.contains('modo-ultra');
    if (!on) {
      const out = document.querySelector('#ultra-sair');
      if (out) out.click();
      localStorage.setItem('cfg-ultra', '0');
      return !isOn();
    }
    if (isOn()) return true;
    const app = document.querySelector('#app');
    if (!app || app.classList.contains('hidden') || localStorage.getItem('cfg-ultra') === '1') { localStorage.setItem('cfg-ultra', '1'); return true; }
    if (ultraBusy) return false;
    ultraBusy = true;
    try {
      let sw = document.querySelector('#cfg-ultra');
      let opened = false;
      if (!sw) {
        const btn = document.querySelector('#btn-config');
        if (!btn) return false;
        btn.click();
        opened = true;
        for (let i = 0; i < 30 && !(sw = document.querySelector('#cfg-ultra')); i++) await wait(100);
      }
      if (sw && sw.getAttribute('aria-checked') !== 'true') sw.click();
      await wait(300);
      const modal = document.querySelector('#modal');
      if (opened && modal && !modal.classList.contains('hidden')) { const x = document.querySelector('#modal-fechar'); if (x) x.click(); }
      return isOn();
    } finally {
      ultraBusy = false;
    }
  }

  // ───────────────────────── eco de cliques ─────────────────────────
  const CLICKABLE = 'button, a, input, select, textarea, label, summary, [role=button], [role=tab], [role=menuitem], [role=option], [onclick], [tabindex]';
  const labelOf = (el) => String(el.getAttribute('aria-label') || el.getAttribute('title') || el.innerText || el.value || '')
    .trim().replace(/\s+/g, ' ').slice(0, 80);
  function pathOf(el) {
    const parts = [];
    for (; el && el !== document.body && el.parentElement; el = el.parentElement) {
      const same = [...el.parentElement.children].filter((c) => c.tagName === el.tagName);
      parts.unshift(el.tagName.toLowerCase() + (same.length > 1 ? `:nth-of-type(${same.indexOf(el) + 1})` : ''));
    }
    return parts.length ? 'body > ' + parts.join(' > ') : 'body';
  }
  addEventListener('click', (e) => {
    if (!e.isTrusted || !(e.target instanceof Element)) return;
    const el = e.target.closest(CLICKABLE) || e.target;
    // Nunca repetir cliques em campos de texto (senha, chat, etc.).
    if (el.matches('input:not([type=button]):not([type=submit]):not([type=checkbox]):not([type=radio]), textarea, [contenteditable]')) return;
    const r = el.getBoundingClientRect();
    bridge.click({
      path: pathOf(el), tag: el.tagName.toLowerCase(), text: labelOf(el),
      fx: r.width ? (e.clientX - r.left) / r.width : 0.5, fy: r.height ? (e.clientY - r.top) / r.height : 0.5,
    });
  }, true);

  function replayClick(c) {
    let el = null;
    try { el = document.querySelector(c.path); } catch { /* caminho inválido */ }
    if (!el || el.tagName.toLowerCase() !== c.tag || (c.text && labelOf(el) !== c.text)) {
      // O mesmo botão pode ter mudado de lugar: procura pelo texto.
      el = c.text ? [...document.querySelectorAll(c.tag)].find((x) => labelOf(x) === c.text && x.offsetParent !== null) || null : null;
    }
    if (!el) return 'não achei';
    const r = el.getBoundingClientRect();
    const x = r.left + r.width * c.fx;
    const y = r.top + r.height * c.fy;
    const opts = { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, view: window, button: 0 };
    el.dispatchEvent(new PointerEvent('pointerdown', opts));
    el.dispatchEvent(new MouseEvent('mousedown', opts));
    el.dispatchEvent(new PointerEvent('pointerup', opts));
    el.dispatchEvent(new MouseEvent('mouseup', opts));
    el.click();
    return 'ok';
  }

  // ───────────────────────── atalhos e relatório ─────────────────────────
  addEventListener('keydown', (e) => {
    if (e.key === 'F11' || e.key === 'F5' || (e.ctrlKey && /^[1-4]$/.test(e.key))) { e.preventDefault(); bridge.key(e.ctrlKey ? `Ctrl+${e.key}` : e.key); }
  }, true);

  function loginScreen() {
    const p = document.querySelector('#portal');
    const l = document.querySelector('#login');
    return !!p && !!l && !p.classList.contains('hidden') && !l.classList.contains('hidden');
  }

  setInterval(() => { if (premium) try { premium.tick(); } catch (e) { noteOnce('premium-err', 'erro na recompra: ' + e.message); } }, 1000);
  setInterval(() => {
    let s = null;
    let off = null;
    try { s = summary(); } catch { /* ainda sem estado */ }
    try { off = official(); } catch { /* idem */ }
    let link = null;
    try { link = linked(); } catch { /* idem */ }
    let boosts = null;
    try { boosts = bonuses(); } catch { /* idem */ }
    bridge.report({
      connected: !!(s && s.connected), gold: s && s.connected ? s.gold : null, nick: (s && s.nick) || null,
      login: loginScreen(), url: location.href, restock: s, official: off, linked: link, bonus: boosts,
      ultra: document.documentElement.classList.contains('modo-ultra'),
      gains: Object.assign({ page: PAGE }, gains), prey: s && s.connected ? preyStatus() : null,
      rare: rareGot, idleFor: hunted ? Date.now() - lastKillAt : 0, low: s && s.connected && itemList ? lowStock() : [],
      closed: closed && !(s && s.connected) ? closed : null, kinds,
    });
  }, 1000);

  if (boot && boot.restock) configure(boot.restock);

  // ───────────────────────── Premium ─────────────────────────
  // O que o módulo fechado enxerga. Nada aqui compra: sem o módulo, o deck só mostra o catálogo e avisa estoque.
  const api = Object.freeze({
    n, fmt, note, noteOnce, shown, paidPrice, GOLDEN,
    acc: () => acc, cfg: () => cfg, balls: () => ballCatalog,
    connected: () => !!(ws && ws.readyState === 1),
    send: (msg) => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(msg)); },
    itemsReady: () => !!itemList, fetchItems, sold, goldenItem, owned, sumOwned, choosePotion, goldenPicked,
  });
  function loadPremium(factory) {
    if (typeof factory !== 'function') return false;
    try {
      const p = factory(api);
      if (!p || typeof p.tick !== 'function') return false;
      const was = !!premium;
      premium = p;
      if (!was) note('Premium ativo: recompra liberada');
      return true;
    } catch (e) {
      noteOnce('premium-load', 'não carreguei o Premium: ' + e.message);
      return false;
    }
  }
  function unloadPremium() {
    if (!premium) return false;
    premium = null;
    note('Premium inativo: recompra parada');
    return true;
  }
  if (premiumFactory) loadPremium(premiumFactory);

  // Modo leve (conta fora da tela): pausa animações e transições até ela voltar.
  let lightStyle = null;
  function setLight(on) {
    if (on && !lightStyle) {
      lightStyle = document.createElement('style');
      lightStyle.textContent = '*,*::before,*::after{animation-play-state:paused!important;transition:none!important}';
      (document.head || document.documentElement).appendChild(lightStyle);
    } else if (!on && lightStyle) { lightStyle.remove(); lightStyle = null; }
    return !!lightStyle;
  }
  function openPrey() { const el = document.querySelector('#cena-prey'); if (!el) return false; el.click(); return true; }

  Object.defineProperty(window, '__deckGame', {
    value: Object.freeze({
      configure, summary, official, replayClick, setUltra, setLight, openPrey, loadPremium, unloadPremium,
      setMotion(on) { reduceMotion = !!on; applyMotion(); return reduceMotion; },
    }),
  });
});
