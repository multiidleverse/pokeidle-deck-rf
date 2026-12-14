// Hunts: o que cada hunt rendeu DE VERDADE, por conta e por pokémon ativo, medido a partir do relatório de
// 1 s. Um trecho é tempo contínuo na mesma hunt com o mesmo pokémon, com a conta conectada (o tempo morto
// entra, porque faz parte do rendimento). Fica só no PC, em hunts.json, por 14 dias.
const fs = require('fs');

const FIELDS = ['kills', 'xp', 'gold', 'loot', 'spent', 'shinySeen', 'shinies'];
const KEEP_DAYS = 14;
const MIN_SAMPLE = 10 * 60 * 1000; // abaixo disto não mostra o "por hora": amostra curta engana
const GAP = 5000;
const dayKey = (t) => new Date(t).toLocaleDateString('sv-SE');
const SHINY_RATE_MIN = 5; // abaixo disto o shiny é raro demais para virar taxa: mostra contagem e horas
const hoursTxt = (ms) => (ms / 3600000).toFixed(1).replace('.', ',');
// Shiny medido de uma hunt: só com amostra suficiente (msS = tempo medido COM a contagem de shiny; linhas antigas, de antes
// desta contagem, não entram no tempo). Poucos shinies: "1 em 3,2 h"; a partir de 5, taxa por hora.
function shinyInfo(seen, caps, ms) {
  seen = Math.max(0, Number(seen) || 0); caps = Math.max(0, Number(caps) || 0); ms = Math.max(0, Number(ms) || 0);
  if (ms < MIN_SAMPLE) return { seen, caps, ms, h: null, label: null, capLabel: null };
  const h = seen >= SHINY_RATE_MIN ? (seen * 3600000) / ms : null;
  const label = h != null ? `${h.toFixed(1).replace('.', ',')}/h` : `${seen} em ${hoursTxt(ms)} h`;
  return { seen, caps, ms, h, label, capLabel: `${caps} em ${hoursTxt(ms)} h` };
}
const text = (v, max = 60) => String(v ?? '').slice(0, max);

function create({ file, now = () => Date.now() }) {
  let days = {};
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (raw && typeof raw.days === 'object') days = raw.days;
  } catch { /* primeira vez */ }
  let dirty = false;
  const last = new Map(); // id → { at, page, key, gains }

  function onReport(id, r) {
    const t = now();
    const g = r && r.gains;
    const h = r && r.connected && r.hunt && r.hunt.slug ? r.hunt : null;
    if (!g || typeof g !== 'object') { last.delete(id); return; }
    const gains = Object.fromEntries(FIELDS.map((k) => [k, Math.max(0, Number(g[k]) || 0)]));
    const key = h ? `${id}|${text(h.slug)}|${text(h.pk && h.pk.id)}` : null;
    const prev = last.get(id);
    last.set(id, { at: t, page: g.page, key, gains });
    // Só soma entre dois relatórios seguidos na mesma hunt e com o mesmo pokémon.
    if (!key || !prev || prev.key !== key || prev.page !== g.page || t - prev.at > GAP || FIELDS.some((k) => gains[k] < prev.gains[k])) return;
    const day = dayKey(t);
    if (!days[day]) days[day] = {};
    if (!days[day][key]) {
      days[day][key] = { id, slug: text(h.slug), name: text(h.name) || text(h.slug), level: Number(h.level) || null,
        pkId: h.pk && h.pk.id != null ? text(h.pk.id, 20) : null, pk: text(h.pk && h.pk.name), pkLevel: null, ms: 0, msS: 0, ...Object.fromEntries(FIELDS.map((k) => [k, 0])), at: t };
    }
    const row = days[day][key];
    row.ms += t - prev.at;
    // Linhas gravadas antes do Shiny/h não têm estes campos; o tempo só conta se o relatório trouxe a contagem.
    if (g.shinySeen != null) row.msS = (row.msS || 0) + (t - prev.at);
    row.pkLevel = Number(h.pk && h.pk.level) || row.pkLevel;
    row.at = t;
    for (const k of FIELDS) row[k] = (row[k] || 0) + gains[k] - prev.gains[k];
    dirty = true;
  }

  // Linhas de uma conta, da que mais rende XP para a que menos (as de amostra curta por último).
  function summary(id) {
    const rows = new Map();
    for (const byKey of Object.values(days)) {
      for (const [key, d] of Object.entries(byKey)) {
        if (d.id !== id) continue;
        const sum = rows.get(key) || { ...d, ms: 0, msS: 0, at: 0, ...Object.fromEntries(FIELDS.map((k) => [k, 0])) };
        sum.ms += d.ms;
        sum.msS += d.msS || 0;
        for (const k of FIELDS) sum[k] = (sum[k] || 0) + (d[k] || 0);
        if (d.at >= sum.at) Object.assign(sum, { at: d.at, pkLevel: d.pkLevel, name: d.name, level: d.level });
        rows.set(key, sum);
      }
    }
    const rate = (v, ms) => (ms >= MIN_SAMPLE ? (v * 3600000) / ms : null);
    return [...rows.values()]
      .map((s) => ({ slug: s.slug, name: s.name, level: s.level, pkId: s.pkId ?? null, pk: s.pk, pkLevel: s.pkLevel, ms: s.ms, at: s.at, kills: s.kills,
        killsH: rate(s.kills, s.ms), xpH: rate(s.xp, s.ms), netH: rate(s.gold + s.loot - s.spent, s.ms), shiny: shinyInfo(s.shinySeen, s.shinies, s.msS) }))
      .sort((a, b) => (b.xpH ?? -1) - (a.xpH ?? -1) || b.ms - a.ms);
  }

  // Onde caçar: junta a estimativa do jogo (só nível e quantidade de monstros) com o que o deck mediu com este
  // pokémon. Hunts medidas mostram o real; as outras ganham um palpite pela razão real/estimado (mediana).
  function advise(rows, est, pkId, pkName) {
    if (!est || !Array.isArray(est.list) || !est.list.length) return null;
    const mine = rows.filter((r) => (pkId != null ? r.pkId === text(pkId, 20) : r.pk === pkName));
    const bySlug = new Map(mine.map((r) => [r.slug, r]));
    const estOf = new Map(est.list.map((h) => [h.slug, h]));
    const open = est.list.filter((h) => !est.level || h.level <= est.level);
    const ratios = mine.filter((r) => r.xpH != null && estOf.has(r.slug) && estOf.get(r.slug).xp > 0)
      .map((r) => r.xpH / estOf.get(r.slug).xp).sort((a, b) => a - b);
    const k = ratios.length ? ratios[Math.floor(ratios.length / 2)] : null;
    const items = est.list.map((h) => {
      const r = bySlug.get(h.slug);
      const real = r && r.xpH != null ? r : null;
      return { slug: h.slug, name: h.name, level: h.level, lt: h.lt || null, region: h.region || null, area: h.area || null, types: h.types || [], species: h.species || [],
        weak: h.weak || [], resist: h.resist || [], open: !est.level || h.level <= est.level,
        estXp: h.xp, estXpTr: h.xpTr ?? null, estGold: h.gold, perKill: { xp: h.xpK ?? null, xpTr: h.xpTrK ?? null, gold: h.goldK ?? null, xpRaw: h.xpKRaw ?? null, xpTrRaw: h.xpTrKRaw ?? null, goldRaw: h.goldKRaw ?? null }, estXpRaw: h.xpRaw ?? null, estXpTrRaw: h.xpTrRaw ?? null, estGoldRaw: h.goldRaw ?? null, estKills: h.kills, ttk: h.ttk ?? null, risk: h.risk ?? null, sim: !!h.sim, ms: r ? r.ms : 0, kills: r ? r.kills : 0,
        xpH: real ? real.xpH : null, netH: real ? real.netH : null, killsH: real ? real.killsH : null, shiny: r ? r.shiny : null,
        eff: real && h.kills > 0 ? real.killsH / h.kills : null, guess: !real && k ? Math.round(h.xp * k) : null };
    }).sort((a, b) => b.level - a.level || b.estXp - a.estXp);
    const measured = items.filter((i) => i.open && i.xpH != null);
    const steady = measured.filter((i) => i.eff != null && i.eff >= 0.85);
    const best = (steady.length ? steady : measured).slice().sort((a, b) => b.xpH - a.xpH)[0] || null;
    const next = best ? items.filter((i) => i.open && i.xpH == null && i.level > best.level).sort((a, b) => a.level - b.level)[0] || null : null;
    // Pelo motor (pokémon ativo contra os monstros): a de maior XP/h entre as liberadas com risco aceitável (abaixo de 10%).
    const simOpen = items.filter((i) => i.open && i.sim && i.estXp > 0);
    const safe = simOpen.filter((i) => i.risk == null || i.risk < 10);
    const topSim = (safe.length ? safe : simOpen).slice().sort((a, b) => b.estXp - a.estXp)[0] || null;
    return { items, level: est.level || null, best, next, topSim, simPk: est.simPk || null, model: est.model || null, factor: k, topLevel: open.length ? Math.max(...open.map((h) => h.level)) : null };
  }

  function flush() {
    if (!dirty) return;
    const keys = Object.keys(days).sort();
    for (const d of keys.slice(0, Math.max(0, keys.length - KEEP_DAYS))) delete days[d];
    try {
      const tmp = file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify({ days }));
      fs.renameSync(tmp, file);
      dirty = false;
    } catch { /* tenta no próximo ciclo */ }
  }

  return { onReport, summary, advise, flush };
}

module.exports = { create, MIN_SAMPLE, shinyInfo };
