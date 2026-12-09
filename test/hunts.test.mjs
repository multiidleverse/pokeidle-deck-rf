import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const require = createRequire(import.meta.url);
const { create } = require('../src/hunts.js');

const MIN = 60 * 1000;
const file = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'hunts-')), 'hunts.json');
const hunt = (slug, pk = 1) => ({ slug, name: slug.toUpperCase(), level: 10, pk: { id: pk, name: `pk${pk}`, level: 5 } });

function rig() {
  let now = 1_800_000_000_000;
  const f = file();
  const hunts = create({ file: f, now: () => now });
  const total = { kills: 0, xp: 0, gold: 0, loot: 0, spent: 0 };
  let page = 'p1';
  // um relatório por segundo, como o inject.js manda
  const run = (seconds, h, per = {}, connected = true) => {
    for (let i = 0; i < seconds; i++) {
      now += 1000;
      for (const k of Object.keys(total)) total[k] += per[k] || 0;
      hunts.onReport('a', { connected, hunt: h, gains: { page, ...total } });
    }
  };
  const reload = () => { page += 'x'; for (const k of Object.keys(total)) total[k] = 0; };
  return { hunts, run, reload, file: f, skip: (ms) => { now += ms; }, at: () => now };
}

test('mede por hunt e pokémon, com o líquido somando o loot', () => {
  const r = rig();
  r.run(20 * 60 + 1, hunt('floresta'), { kills: 1, xp: 10, gold: 5, loot: 3, spent: 2 });
  r.run(60, hunt('caverna'), { xp: 100 });
  const [a, b] = r.hunts.summary('a');
  assert.equal(a.slug, 'floresta');
  assert.equal(a.ms, 20 * MIN);
  assert.equal(a.xpH, 36000);
  assert.equal(a.netH, 6 * 3600);
  assert.equal(a.killsH, 3600);
  assert.deepEqual([b.slug, b.xpH], ['caverna', null]);
  assert.deepEqual(r.hunts.summary('b'), []);
});

test('não soma o que não é a mesma hunt contínua: troca, desconexão, recarga, buraco', () => {
  const r = rig();
  r.run(11, hunt('floresta'), { xp: 10 });
  r.run(1, hunt('caverna'), { xp: 999 }); // o ganho da virada não vai para ninguém
  r.run(1, hunt('floresta'), { xp: 999 });
  r.run(5, hunt('floresta'), { xp: 10 }, false);
  r.run(5, null, { xp: 999 });
  r.skip(10 * MIN);
  r.run(1, hunt('floresta'), { xp: 999 });
  r.reload();
  r.run(1, hunt('floresta'), { xp: 999 });
  r.run(1, hunt('floresta', 2), { xp: 999 });
  const rows = r.hunts.summary('a');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].ms, 10 * 1000);
});

test('conselho: mede, compara com a estimativa do jogo e sugere a próxima hunt', () => {
  const r = rig();
  r.run(15 * 60, { ...hunt('floresta'), level: 10 }, { kills: 1, xp: 10 });
  const est = { level: 25, list: [
    { slug: 'floresta', name: 'Floresta', level: 10, xp: 20000, gold: 1000, kills: 3600 },
    { slug: 'caverna', name: 'Caverna', level: 20, xp: 40000, gold: 2000, kills: 3600 },
    { slug: 'montanha', name: 'Montanha', level: 30, xp: 60000, gold: 3000, kills: 3600 } ] };
  const d = r.hunts.advise(r.hunts.summary('a'), est, 1, 'pk1');
  assert.deepEqual(d.items.filter((i) => i.open).map((i) => i.slug), ['caverna', 'floresta'], 'a montanha está bloqueada pelo nível');
  assert.equal(d.items.find((i) => i.slug === 'montanha').open, false);
  assert.equal(d.best.slug, 'floresta');
  assert.equal(d.best.eff, 1);
  assert.equal(d.next.slug, 'caverna');
  assert.equal(d.factor, 1.8);
  assert.equal(d.items.find((i) => i.slug === 'caverna').guess, 72000);
  assert.equal(r.hunts.advise([], null, 1, 'pk1'), null);
  const other = r.hunts.advise(r.hunts.summary('a'), est, 99, 'outro');
  assert.equal(other.best, null, 'outro pokémon não herda a medição');
});

test('grava, recarrega e guarda só 14 dias', () => {
  const r = rig();
  for (let d = 0; d < 20; d++) { r.run(3, hunt(`h${d}`), { kills: 1 }); r.hunts.flush(); r.skip(24 * 60 * MIN); }
  const again = create({ file: r.file, now: r.at });
  assert.equal(again.summary('a').length, 14);
});

test('onde caçar: com a simulação do motor, recomenda a de maior XP/h com risco aceitável', () => {
  const r = rig();
  const est = { at: 1, level: 760, simPk: 'Charizard', list: [
    { slug: 'a', name: 'A', level: 500, xp: 40, xpTr: 40, gold: 1, kills: 800, ttk: 2, risk: 1, sim: 1 },
    { slug: 'b', name: 'B', level: 700, xp: 90, xpTr: 90, gold: 1, kills: 400, ttk: 7, risk: 26, sim: 1 }, // rende mais, mas risco alto
    { slug: 'c', name: 'C', level: 650, xp: 60, xpTr: 60, gold: 1, kills: 500, ttk: 5, risk: 4, sim: 1 },
    { slug: 'd', name: 'D', level: 900, xp: 500, xpTr: 500, gold: 1, kills: 100, ttk: 1, risk: 0, sim: 1 }, // travada
  ] };
  const adv = r.hunts.advise([], est, 1, 'pk1');
  assert.equal(adv.simPk, 'Charizard');
  assert.equal(adv.topSim.slug, 'c');
  assert.equal(adv.items.find((i) => i.slug === 'b').risk, 26);
  assert.equal(adv.items.find((i) => i.slug === 'b').sim, true);
  // sem nenhuma segura, volta para a de maior XP entre as liberadas
  est.list[0].risk = est.list[2].risk = 30;
  assert.equal(r.hunts.advise([], est, 1, 'pk1').topSim.slug, 'b');
});

test('onde caçar: leva junto o XP cru (sem boosts) ao lado do com boosts', () => {
  const r = rig();
  const est = { at: 1, level: 760, list: [{ slug: 'a', name: 'A', level: 10, xp: 300, xpTr: 300, gold: 30, xpRaw: 100, xpTrRaw: 100, goldRaw: 10, kills: 500 }] };
  const it = r.hunts.advise([], est, 1, 'pk1').items[0];
  assert.equal(it.estXp, 300);
  assert.equal(it.estXpRaw, 100);
  assert.equal(it.estGoldRaw, 10);
});
