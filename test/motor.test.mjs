import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const src = fs.readFileSync(path.join(here, '..', 'game', 'inject.js'), 'utf8').replace(/\r\n/g, '\n');
const block = src.slice(src.indexOf('// <<motor'), src.indexOf('// motor>>'));
const { motorHunt, MOTOR } = new Function(`${block}\nreturn { motorHunt, MOTOR };`)();
const { especies, gabarito } = JSON.parse(fs.readFileSync(path.join(here, 'fixtures', 'especies-motor.json'), 'utf8'));

// Tipos como no jogo (carta padrão; só o que as espécies do teste usam).
const T = {
  FIRE: { GRASS: 2, ICE: 2, BUG: 2, STEEL: 2, FIRE: .5, WATER: .5, ROCK: .5, DRAGON: .5 },
  FLYING: { GRASS: 2, FIGHTING: 2, BUG: 2, ELECTRIC: .5, ROCK: .5, STEEL: .5 },
  ROCK: { FIRE: 2, ICE: 2, FLYING: 2, BUG: 2, FIGHTING: .5, GROUND: .5, STEEL: .5 },
};
const ef = (a, t1, t2) => [t1, t2].filter(Boolean).reduce((m, t) => m * ((T[a] || {})[t] ?? 1), 1);
const ch = especies.Charizard;
// Charizard Nv 753 da ficha usada no gabarito
const me = { level: 753, hp: 1631, atk: 1589, def: 1520, spAtk: 1877, spDef: 1601, types: ch.types, attacks: ch.attacks };
const sim = (nome, nivel) => motorHunt(me, especies[nome], nivel, ef);

test('motor: abates/h e tempo de abate perto do gabarito do /hunt de referência', () => {
  for (const g of gabarito) {
    const r = sim(g.nome, g.nivel);
    assert.ok(r && r.kph > 0, g.nome);
    const erro = Math.abs(Math.log(r.kph / g.kph));
    assert.ok(erro < Math.log(1.3), `${g.nome}: ${Math.round(r.kph)} abates/h contra ${g.kph} de referência`);
    assert.ok(Math.abs(r.ttk - g.ttk) < 2.5 + g.ttk * 0.4, `${g.nome}: mata em ${r.ttk.toFixed(1)} s contra ${g.ttk} de referência`);
  }
});

test('motor: a ordem das hunts segue a da referência (quem mata mais rápido rende mais abates)', () => {
  const ordem = ['Exeggutor', 'Kangaskhan'].map((n) => sim(n, n === 'Kangaskhan' ? 80 : 100).kph);
  assert.ok(ordem.every((k) => k > 1000));
  assert.ok(sim('Nincada', 500).kph > sim('Heracross', 470).kph);
  assert.ok(sim('Heracross', 470).kph > sim('Metang', 650).kph);
  assert.ok(sim('Metang', 650).ttk > sim('Ninjask', 700).ttk);
});

test('motor: pokémon mais fraco leva mais tempo e rende menos; sem golpe útil, a hunt fica bloqueada', () => {
  const forte = sim('Ninjask', 700);
  const fraco = motorHunt({ ...me, atk: me.atk / 4, spAtk: me.spAtk / 4 }, especies.Ninjask, 700, ef);
  assert.ok(fraco.ttk > forte.ttk * 3.5 && fraco.kph < forte.kph);
  const semGolpe = motorHunt({ ...me, attacks: [] }, especies.Ninjask, 700, ef);
  assert.equal(semGolpe.blocked, true);
  assert.equal(semGolpe.kph, 0);
  assert.equal(motorHunt(null, especies.Ninjask, 700, ef), null);
});

test('motor: o risco cresce com o combate mais longo e é só uma ordem de grandeza', () => {
  const curto = sim('Exeggutor', 100);
  const longo = sim('Metang', 650);
  assert.ok(curto.risk < 3, 'hunt de abate instantâneo é de risco baixo');
  assert.ok(longo.risk > curto.risk);
  assert.ok(MOTOR.K > 0);
});

test('motor: com AoE os abates/h seguem o /hunt de referência (mesmo tempo de abate, menos tempo por abate)', () => {
  const aoe = (ttk) => 3600 / (MOTOR.aoeBase + MOTOR.aoePorTtk * ttk);
  const ref = [[0, 1203], [0.6, 1048], [1.6, 948], [1.7, 981], [2.1, 964], [4.1, 804], [5.2, 733], [7, 622], [12.1, 441]];
  for (const [ttk, kph] of ref) assert.ok(Math.abs(Math.log(aoe(ttk) / kph)) < Math.log(1.12), 'AoE: ttk ' + ttk + ': ' + Math.round(aoe(ttk)) + ' contra ' + kph);
  assert.ok(aoe(7) > 3600 / (MOTOR.segBase + MOTOR.segPorTtk * 7));
  // tipo do dia: os monstros do tipo levam ~5x mais tempo para cair (Shedinja 1,7 s → 8,8 s na referência)
  assert.ok(Math.abs(1.7 * MOTOR.dayHp - 8.8) < 0.5);
});
