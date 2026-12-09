// Roda no mundo principal da página do PokeIdle, antes dos scripts do jogo.
// Acompanha o socket do jogo (welcome + deltas de estado), manda o relatório ao deck, avisa os cliques
// reais (para o eco) e troca o "reduzir movimento". A recompra automática é do MultiIdleVerse Premium: o
// módulo fechado chega por `premiumFactory` (ou depois, por `__deckGame.loadPremium`) e usa a `api` abaixo.
// Recebe `bridge` (funções do preload), `boot` (config inicial) e `premiumFactory` (ou null).
(function deckGame(bridge, boot, premiumFactory) {
  if (window.top !== window || window.__deckGame) return;

  // ───────────────────────── estado da conta pelo socket ─────────────────────────
  const KEYS = ['gold', 'balls', 'items', 'automation', 'activeId', 'nick', 'twitch', 'kick', 'huntSlug', 'noCentro', 'torre', 'casa', 'boss', 'mistico', 'safari', 'level', 'loja', 'guildBonusPct', 'guild'];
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
  let pkById = new Map(); // id → { nome, level, speciesId, ivs… } (com qual pokémon a hunt foi medida e quais são os stats dele)
  let huntList = new Map(); // slug → { nome, nivel, especies: [{ pokeId, pontos }] }
  let typeTable = {};
  let boostTypes = [];
  let analyser = null; // o módulo de contas do próprio jogo (hunt-analyser.mjs); false = não deu para usar
  let analyserTried = false;
  let estAt = 0;
  let staticSent = false;
  let creaturesTried = false;
  const bootAt = Date.now();
  const creatureTypes = new Map(); // pokeId → tipos da espécie (para tipo, fraquezas e resistências da hunt)
  const creatureInfo = new Map(); // pokeId → ficha da espécie (nome, looktype, bases) — o jogo usa isto para os stats
  const iconUrl = new Map(); // looktype → imagem pronta (data URL) ou null se não deu
  const iconPending = new Set();
  const iconDbg = { ok: 0, vazios: 0, erro: null, mods: 'carregando' }; // para o painel dizer por que um ícone não veio
  const iconWanted = new Set(); // espécies que o deck vai querer ver; o relatório de 1 s vai fazendo uma fila
  const iconFresh = new Map(); // ícones ainda não mandados ao deck
  let mods = null; // { stats, sprites } — módulos do próprio jogo, carregados sob demanda; false = não deu
  let modsTried = false;
  let lootPrice = new Map(); // item que cai → preço no NPC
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
  const gains = { kills: 0, bosses: 0, xp: 0, xpPk: 0, gold: 0, caps: 0, shinySeen: 0, shinies: 0, spent: 0, rare: 0, loot: 0 };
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
        huntList = new Map((Array.isArray(m.hunts) ? m.hunts : []).filter((h) => h && h.slug).map((h) => [h.slug, { nome: h.nome, nivel: h.nivel, regiao: h.regiao || null, area: h.area || null,
          especies: (Array.isArray(h.especies) ? h.especies : []).map((e) => ({ pokeId: e && e.pokeId, nome: e && e.nome ? String(e.nome).slice(0, 40) : null, pontos: Number(e && e.pontos) || 0 })) }]));
        staticSent = false;
        typeTable = m.tabelaTipos && typeof m.tabelaTipos === 'object' ? m.tabelaTipos : {};
        boostTypes = Array.isArray(m.tiposBoost) ? m.tiposBoost : [];
        loadAnalyser();
        loadCreatures();
        loadMods();
        closed = null;
        applyState(m.estado, true);
        fetchItems();
        break;
      case 'estado': applyState(m.estado, false); break;
      case 'batalha': for (const e of m.ev || []) if (e && typeof e === 'object') onBattle(e); break;
      case 'erro': lastRefusal = { at: Date.now(), text: String(m.msg || m.chave || 'recusado').slice(0, 120) }; if (premium) premium.onRefused(m); break;
      case 'mercado.favPreco': onFavPrice(m); break;
    }
  }

  function applyState(st, full) {
    if (!st || typeof st !== 'object') return;
    if (full || st.cheio || !acc) { acc = {}; hpById = new Map(); pkById = new Map(); }
    for (const k of KEYS) if (k in st) acc[k] = st[k];
    if (Array.isArray(st.pokemons)) hpById = new Map(st.pokemons.map((p) => [p.id, p.maxHp]));
    for (const p of st.pkMud || []) hpById.set(p.id, p.maxHp);
    for (const id of st.pkFora || []) hpById.delete(id);
    const pk = (p) => {
      const old = pkById.get(p.id) || {};
      const pick = (k) => (p[k] !== undefined ? p[k] : old[k]);
      pkById.set(p.id, { nome: p.nome ?? old.nome, level: p.level ?? old.level, speciesId: pick('speciesId'), ivs: pick('ivs'), shiny: pick('shiny'), potencia: pick('potencia'),
        quality: pick('quality'), qualidade: pick('qualidade'), refino: pick('refino'), looktype: pick('looktype') });
    };
    if (Array.isArray(st.pokemons)) { pkById = new Map(); st.pokemons.forEach(pk); }
    (st.pkMud || []).forEach(pk);
    (st.pkParcial || []).filter((p) => p && pkById.has(p.id)).forEach(pk);
    for (const id of st.pkFora || []) pkById.delete(id);
  }

  function fetchItems() {
    if (itemList || Date.now() < itemListRetry) return;
    itemListRetry = Date.now() + 30000;
    fetch('/assets/items.json', { cache: 'no-store' })
      .then((r) => r.json())
      .then((j) => {
        itemList = (j.items || []).filter((i) => i.category === 'heal' || i.category === 'revive');
        lootPrice = new Map((j.items || []).filter((i) => (i.category === 'loot' || i.category === 'stone') && i.npcPrice > 0).map((i) => [i.id, i.npcPrice]));
      })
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
      if (d) gains.loot += (lootPrice.get(d.itemId) || 0) * (n(d.qtd) || 1);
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

  // Estimativa do próprio jogo para cada hunt (o Hunt Analyser). A conta só usa o nível da hunt e a quantidade de
  // monstros: ela não sabe se o seu pokémon aguenta. Roda no máximo a cada 60 s e some se o jogo mudar a função.
  function loadAnalyser() {
    if (analyserTried) return;
    analyserTried = true;
    // __deckTestImport: só o Electron falso do teste define (a vm dele não carrega módulos de uma página).
    (typeof __deckTestImport === 'function' ? __deckTestImport('/hunt-analyser.mjs') : import('/hunt-analyser.mjs')).then((m) => { analyser = typeof m.analisarHunt === 'function' ? m : false; }).catch(() => { analyser = false; });
  }
  // Tipos das espécies: arquivos que a própria página já baixa (creatures*.json).
  function loadCreatures() {
    if (creaturesTried) return;
    creaturesTried = true;
    for (const u of ['/assets/creatures.json', '/assets/creatures-novos.json', '/assets/creatures-outland-novos.json']) {
      try {
        fetch(u).then((r) => (r.ok ? r.json() : null)).then((j) => {
          const list = Array.isArray(j) ? j : j && Array.isArray(j.creatures) ? j.creatures : [];
          for (const c of list) {
            if (!c || c.pokeId == null || creatureTypes.has(c.pokeId)) continue;
            creatureTypes.set(c.pokeId, [c.type1, c.type2].filter(Boolean));
            creatureInfo.set(c.pokeId, { name: c.name, looktype: c.looktype, baseHp: c.baseHp, baseAtk: c.baseAtk, baseDef: c.baseDef, baseSpAtk: c.baseSpAtk, baseSpDef: c.baseSpDef, baseSpeed: c.baseSpeed, pokeId: c.pokeId,
              attacks: (Array.isArray(c.attacks) ? c.attacks : []).map((a) => ({ power: Number(a.power) || 0, type: a.type, category: a.category, cooldownMs: Number(a.cooldownMs) || 0, learnLevel: Number(a.learnLevel) || 1 })) });
          }
          staticSent = false;
        }).catch(() => {});
      } catch { /* sem fetch */ }
    }
  }
  // Módulos do próprio jogo: a conta de stats e as folhas de desenho (para o ícone de cada espécie).
  function loadMods() {
    if (modsTried) return;
    modsTried = true;
    const imp = (u) => (typeof __deckTestImport === 'function' ? __deckTestImport(u) : import(u));
    Promise.all([imp('/shared/ginasios.mjs'), imp('/sprites.mjs')])
      .then(([g, sp]) => { mods = typeof g.statsNoNivel === 'function' && typeof sp.carregarOutfit === 'function' && typeof sp.quadrosDe === 'function' ? { stats: g.statsNoNivel, sprites: sp } : false; iconDbg.mods = mods ? 'ok' : 'sem as funções'; })
      .catch((e) => { mods = false; iconDbg.mods = 'falhou'; iconDbg.erro = String(e && e.message || e).slice(0, 120); });
  }
  // Ícone da espécie (o primeiro quadro do desenho), recortado num quadrado de 48 px.
  function wantIcon(looktype) { const key = String(looktype || ''); if (key && !iconUrl.has(key)) iconWanted.add(key); }
  function pumpIcons() {
    if (!mods) return;
    for (const key of iconWanted) {
      if (iconPending.size >= 16) return;
      if (iconUrl.has(key) || iconPending.has(key)) { iconWanted.delete(key); continue; }
      iconWanted.delete(key);
      makeIcon(key);
    }
  }
  function makeIcon(key) {
    const looktype = key;
    iconPending.add(key);
    // Um desenho que nunca carrega não pode prender a fila (são 4 por vez): desiste em 8 s e tenta de novo daqui a 1 min.
    Promise.race([mods.sprites.carregarOutfit(Number(looktype)), new Promise((_, rej) => setTimeout(() => rej(new Error('demorou')), 8000))]).then((sp) => {
      const q = sp && mods.sprites.quadrosDe(sp, 3)[0];
      const img = q && sp.imagens[q.pagina];
      if (!img) { iconDbg.vazios++; return null; }
      const tam = 48;
      const k = Math.min(tam / q.w, tam / q.h, 1);
      const w = Math.max(1, Math.round(q.w * k));
      const hh = Math.max(1, Math.round(q.h * k));
      const cv = document.createElement('canvas');
      cv.width = tam; cv.height = tam;
      const ctx = cv.getContext('2d');
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(img, q.x, q.y, q.w, q.h, (tam - w) >> 1, tam - hh - 2, w, hh);
      return cv.toDataURL();
    }).catch((e) => { iconDbg.erro = String(e && e.message || e).slice(0, 120); return null; }).then((url) => {
      iconPending.delete(key);
      if (url) { iconUrl.set(key, url); iconFresh.set(key, url); iconDbg.ok++; } else setTimeout(() => iconUrl.delete(key), 60000); // tenta de novo daqui a 1 min
      if (!url) iconUrl.set(key, null);
    });
  }
  // Até 12 ícones novos por relatório (a rede do deck não precisa de tudo de uma vez).
  function freshIcons() {
    pumpIcons();
    if (!iconFresh.size) return null;
    const out = {};
    for (const [k, v] of iconFresh) { out[k] = v; iconFresh.delete(k); if (Object.keys(out).length >= 40) break; }
    return out;
  }
  let nameIdx = null;
  let nameIdxN = -1;
  function infoByName(nome) {
    if (!nome) return null;
    if (!nameIdx || nameIdxN !== creatureInfo.size) { nameIdx = new Map(); for (const c of creatureInfo.values()) if (c.name && !nameIdx.has(c.name.toLowerCase())) nameIdx.set(c.name.toLowerCase(), c); nameIdxN = creatureInfo.size; }
    const n = String(nome).toLowerCase();
    return nameIdx.get(n) || nameIdx.get(n.split(' ')[0]) || null;
  }
  // O pokémon ativo como o motor precisa: nível, stats reais, tipos e golpes. Null se ainda faltar algum dado.
  function meForMotor() {
    if (!acc || !mods) return null;
    const p = pkById.get(acc.activeId);
    const sp = p && p.speciesId != null ? creatureInfo.get(p.speciesId) : null;
    if (!p || !sp || !p.ivs || !sp.attacks) return null;
    let st = null;
    try { st = mods.stats(p, sp, p.level); } catch { st = null; }
    if (!st) return null;
    return { name: p.nome || sp.name, level: Number(p.level) || 1, hp: st.hp, atk: st.atk, def: st.def, spAtk: st.spAtk, spDef: st.spDef, types: creatureTypes.get(sp.pokeId) || [], attacks: sp.attacks };
  }
  // <<motor
  // Motor próprio das hunts: quanto o pokémon ATIVO leva para derrotar os monstros (ttk), quantos abates por hora
  // isso dá e o risco de cair. Modelo simples e físico (dano do jogo / vida do monstro), com as constantes
  // calibradas contra resultados do /hunt de referência (test/fixtures/gabarito-hunt-oficial.md); não usa código de terceiros.
  const MOTOR = { K: 0.0514, segBase: 3.19, segPorTtk: 0.845, aoeBase: 2.971, aoePorTtk: 0.412, dayHp: 5.2, dayRisk: 2, hpExtra: 50, riskA: -3.85, riskT: 0.97, riskS: 0.18, riskP: 0.72 };
  // me: { level, hp, atk, def, spAtk, spDef, types, attacks }; mob: { baseHp, baseAtk, baseSpAtk, baseDef, baseSpDef, types, attacks }; ef(tipoDoGolpe, t1, t2) → multiplicador
  function motorHunt(me, mob, level, ef) {
    if (!me || !mob || !(level > 0) || !me.attacks || !mob.baseHp) return null;
    const [m1, m2] = mob.types || [];
    const lvMe = Number(me.level) || 1;
    let best = 0;
    for (const a of me.attacks) {
      if (!(a.power > 0) || (a.learnLevel || 1) > lvMe) continue;
      const e = ef(a.type, m1, m2);
      if (!(e > 0)) continue;
      const stab = (me.types || []).includes(a.type) ? 1.5 : 1;
      const atk = a.category === 'SPECIAL' ? me.spAtk : me.atk;
      const df = (a.category === 'SPECIAL' ? mob.baseSpDef : mob.baseDef) * level;
      const v = (0.4 * lvMe + 2) * a.power * stab * e * atk / df / (Math.max(400, a.cooldownMs || 2000) / 1000);
      if (v > best) best = v;
    }
    if (!(best > 0)) return { ttk: null, kph: 0, risk: null, blocked: true };
    const ttk = MOTOR.K * (mob.baseHp + MOTOR.hpExtra) * level / best;
    const kph = 3600 / (MOTOR.segBase + MOTOR.segPorTtk * ttk);
    // Risco (só uma ordem de grandeza): cresce com a duração do combate e com o ataque e a velocidade do monstro.
    const risk = Math.max(0, Math.exp(MOTOR.riskA + MOTOR.riskT * Math.log(ttk + 0.5) + MOTOR.riskS * Math.log(Math.max(1, mob.baseSpeed || 1)) + MOTOR.riskP * Math.log(Math.max(1, mob.baseAtk || 1, mob.baseSpAtk || 1))) - 0.7);
    return { ttk, kph, risk };
  }
  // motor>>
  function estimates() {
    const now = Date.now();
    if (!analyser || !acc || !huntList.size || now - estAt < 60000) return null;
    if (!staticSent && !creatureTypes.size && now - bootAt < 20000) return null; // espera os tipos chegarem
    estAt = now;
    const full = !staticSent;
    const ctx = { especies: new Map(), tabelaTipos: typeTable, eu: acc, tiposBoost: boostTypes, farmEventoPct: 0 };
    const list = [];
    const me = meForMotor();
    const ef = (a, t1, t2) => { try { return analyser.efetividade(a, t1, t2, typeTable); } catch { return 1; } };
    try {
      for (const [slug, h] of huntList) {
        const main = h.especies.slice().sort((a, b) => b.pontos - a.pontos)[0];
        // Formas que o jogo não lista nas fichas (ex.: Castform Snowy): usa a espécie-base pelo nome, só com os stats e tipos dela.
        const info = main ? creatureInfo.get(main.pokeId) || infoByName(main.nome) : null;
        const types = (main && (creatureTypes.get(main.pokeId) || (info && creatureTypes.get(info.pokeId)))) || [];
        const r = analyser.analisarHunt({ slug, nome: h.nome, nivel: h.nivel, especies: h.especies }, ctx, types);
        // O mesmo cálculo sem nenhum bônus (VIP, guilda, evento, loot): o número «cru», para comparar com outras fontes.
        let raw = null;
        try { raw = analyser.analisarHunt({ slug, nome: h.nome, nivel: h.nivel, especies: h.especies }, { ...ctx, eu: {} }, types); } catch { raw = null; }
        const row = { slug, xp: r.xpPokemonH, xpTr: r.xpTreinadorH, gold: r.goldH, kills: r.killsH, xpRaw: raw ? raw.xpPokemonH : null, xpTrRaw: raw ? raw.xpTreinadorH : null, goldRaw: raw ? raw.goldH : null };
        // Por abate (com e sem boosts): a tela refaz XP/h e ouro/h quando você liga o AoE ou escolhe o tipo do dia.
        const perKill = (v) => (r.killsH > 0 && v != null ? Math.round((v / r.killsH) * 100) / 100 : null);
        Object.assign(row, { xpK: perKill(r.xpPokemonH), xpTrK: perKill(r.xpTreinadorH), goldK: perKill(r.goldH), xpKRaw: raw ? perKill(raw.xpPokemonH) : null, xpTrKRaw: raw ? perKill(raw.xpTreinadorH) : null, goldKRaw: raw ? perKill(raw.goldH) : null });
        const ltMain = info;
        // O jogo só estima pelo nível e pelo nº de monstros; com o pokémon ativo conhecido, o motor corrige pelo tempo de abate.
        const sim = me && ltMain ? motorHunt(me, { ...ltMain, types }, h.nivel, ef) : null;
        if (sim) {
          const f = r.killsH > 0 ? sim.kph / r.killsH : 0;
          Object.assign(row, { xp: Math.round(r.xpPokemonH * f), xpTr: Math.round(r.xpTreinadorH * f), gold: Math.round(r.goldH * f), kills: Math.round(sim.kph),
            xpRaw: raw ? Math.round(raw.xpPokemonH * f) : null, xpTrRaw: raw ? Math.round(raw.xpTreinadorH * f) : null, goldRaw: raw ? Math.round(raw.goldH * f) : null,
            ttk: sim.ttk == null ? null : Math.round(sim.ttk * 10) / 10, risk: sim.risk == null ? null : Math.round(sim.risk * 10) / 10, sim: 1 });
        }
        if (ltMain && ltMain.looktype) wantIcon(ltMain.looktype);
        if (full) Object.assign(row, { name: h.nome, level: h.nivel, region: h.regiao, area: h.area, types, lt: ltMain ? String(ltMain.looktype) : null,
          species: h.especies.slice().sort((a, b) => b.pontos - a.pontos).map((e) => e.nome).filter(Boolean).slice(0, 4),
          weak: r.tiposFracos || [], resist: r.tiposResiste || [] });
        list.push(row);
      }
    } catch { analyser = false; return null; }
    staticSent = true;
    return { at: now, level: Number(acc.level) || null, full, list, simPk: me ? me.name : null, model: { segBase: MOTOR.segBase, segPorTtk: MOTOR.segPorTtk, aoeBase: MOTOR.aoeBase, aoePorTtk: MOTOR.aoePorTtk, dayHp: MOTOR.dayHp, dayRisk: MOTOR.dayRisk } };
  }

  // Onde a conta está caçando agora (null = fora de hunt, pela regra do jogo, mas o tempo no Centro conta).
  function hunting() {
    if (!acc || !acc.huntSlug || acc.casa?.dentro || acc.boss?.arena || acc.mistico || acc.safari?.dentro || acc.torre) return null;
    const h = huntList.get(acc.huntSlug) || {};
    const p = pkById.get(acc.activeId) || {};
    loadMods();
    const sp = p.speciesId != null ? creatureInfo.get(p.speciesId) : null;
    const lt = (sp && sp.looktype) || p.looktype || null;
    if (lt) wantIcon(lt);
    let stats = null;
    try { stats = mods && sp && p.ivs ? mods.stats(p, sp, p.level) : null; } catch { stats = null; }
    return { slug: acc.huntSlug, name: h.nome || null, level: h.nivel || null, trainer: Number(acc.level) || null,
      pk: { id: acc.activeId ?? null, name: p.nome || null, level: p.level || null, species: sp ? sp.name : null, lt: lt ? String(lt) : null,
        types: sp ? creatureTypes.get(sp.pokeId) || [] : [], shiny: !!p.shiny, stats } };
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
  let ultraWanted = false; // o deck quer o ULTRA ligado: se a página não entrar nele, tenta de novo (poucas vezes)
  let ultraTries = 0;
  let ultraTryAt = 0;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  async function setUltra(on) {
    const isOn = () => document.documentElement.classList.contains('modo-ultra');
    ultraWanted = !!on;
    if (on) ultraTries = 0;
    if (!on) {
      const out = document.querySelector('#ultra-sair');
      if (out) out.click();
      localStorage.setItem('cfg-ultra', '0');
      return !isOn();
    }
    if (isOn()) return true;
    const app = document.querySelector('#app');
    // Sem a conta aberta ainda: só deixa marcado, o jogo liga quando a conta entrar.
    if (!app || app.classList.contains('hidden')) { localStorage.setItem('cfg-ultra', '1'); return true; }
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
      // Marcado no jogo mas a tela não entrou no ULTRA (ficou fora de sincronia): desliga e liga de novo.
      if (sw && sw.getAttribute('aria-checked') === 'true') { sw.click(); await wait(400); sw = document.querySelector('#cfg-ultra') || sw; }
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
  // O ULTRA pedido pelo deck e a página fora dele (conta ainda não pronta, estado fora de sincronia): confere a cada 20 s, até 5 vezes.
  setInterval(() => {
    if (!ultraWanted || ultraBusy || ultraTries >= 5 || Date.now() - ultraTryAt < 20000) return;
    if (document.documentElement.classList.contains('modo-ultra')) { ultraTries = 0; return; }
    const app = document.querySelector('#app');
    if (!app || app.classList.contains('hidden') || !acc) return;
    ultraTryAt = Date.now();
    const tries = ultraTries + 1;
    setUltra(true).catch(() => {}).finally(() => { ultraTries = tries; });
  }, 5000);
  setInterval(() => {
    let s = null;
    let off = null;
    try { s = summary(); } catch { /* ainda sem estado */ }
    try { off = official(); } catch { /* idem */ }
    let link = null;
    try { link = linked(); } catch { /* idem */ }
    let boosts = null;
    try { boosts = bonuses(); } catch { /* idem */ }
    let hunt = null;
    try { hunt = hunting(); } catch { /* idem */ }
    let est = null;
    try { est = estimates(); } catch { /* idem */ }
    bridge.report({
      connected: !!(s && s.connected), gold: s && s.connected ? s.gold : null, nick: (s && s.nick) || null,
      login: loginScreen(), url: location.href, restock: s, official: off, linked: link, bonus: boosts, hunt, est, icons: freshIcons(), iconDbg,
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
  let lastRefusal = null;
  // «Ir caçar»: o mesmo pedido que o jogo manda ao escolher uma hunt no mapa (o servidor decide: espera de troca, nível, combate).
  // Só a pedido do clique do jogador; não entra no meio da Torre, do Safari, de boss, do místico nem da casa.
  function goHunt(slug) {
    if (!acc || !ws || ws.readyState !== 1) return { ok: false, why: 'conta desconectada' };
    const h = huntList.get(String(slug));
    if (!h) return { ok: false, why: 'hunt desconhecida para esta conta' };
    if ((Number(acc.level) || 0) < (Number(h.nivel) || 0)) return { ok: false, why: 'precisa do nível ' + h.nivel + ' de treinador' };
    if (acc.torre) return { ok: false, why: 'saia da Torre antes' };
    if (acc.safari && acc.safari.dentro) return { ok: false, why: 'saia do Safari antes' };
    if (acc.boss && acc.boss.arena) return { ok: false, why: 'saia da arena do boss antes' };
    if (acc.mistico) return { ok: false, why: 'termine o evento místico antes' };
    if (acc.casa && acc.casa.dentro) return { ok: false, why: 'saia da casa antes' };
    if (acc.huntSlug === String(slug) && !acc.noCentro) return { ok: true, already: true };
    lastRefusal = null;
    ws.send(JSON.stringify({ t: 'hunt.select', slug: String(slug) }));
    return { ok: true, sentAt: Date.now() };
  }
  function huntAnswer() { return { slug: acc ? acc.huntSlug || null : null, refusal: lastRefusal }; }
  function openPrey() { const el = document.querySelector('#cena-prey'); if (!el) return false; el.click(); return true; }

  Object.defineProperty(window, '__deckGame', {
    value: Object.freeze({
      configure, summary, official, replayClick, setUltra, setLight, openPrey, goHunt, huntAnswer, loadPremium, unloadPremium,
      setMotion(on) { reduceMotion = !!on; applyMotion(); return reduceMotion; },
    }),
  });
});
