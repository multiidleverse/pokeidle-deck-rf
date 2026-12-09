import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { observe, limit } = createRequire(import.meta.url)('../src/refund.js');

const MIN = 60 * 1000;
const T0 = 1_000_000_000;

// Uma leitura do canal: `read` é o saldo ao chegar, `chest` o baú pego e `spent` o pacote resgatado agora.
function tick(ps, min, read, { chest = 0, spent = 0 } = {}) {
  return observe(ps, { read, points: read + chest, redeemed: spent ? 'XP' : undefined, spent }, T0 + min * MIN);
}

test('ganho normal de assistir e pegar baú não é devolução', () => {
  const ps = {};
  tick(ps, 0, 400, { spent: 300 });
  let points = 100;
  const seen = [];
  for (let min = 2; min <= 28; min += 2) {
    const watch = [6, 10, 16, 20, 26].includes(min) ? 10 : 0;
    const chest = min === 12 || min === 28 ? 50 : 0;
    points += watch;
    seen.push(tick(ps, min, points, { chest }));
    points += chest;
  }
  assert.ok(points >= 100 + 150, 'o cenário ganha metade do pacote');
  assert.deepEqual(seen.filter(Boolean), []);
  assert.ok(!(ps.pausedUntil > T0));
});

test('uma devolução avisa, duas seguidas pausam o canal por 30 min', () => {
  const ps = {};
  tick(ps, 0, 400, { spent: 300 });
  assert.equal(tick(ps, 2, 400, { spent: 300 }), 'refunded');
  assert.equal(limit(ps, T0 + 4 * MIN), 400);
  assert.equal(tick(ps, 4, 400), 'paused');
  assert.equal(ps.pausedUntil, T0 + 34 * MIN);
});

test('um salto isolado (raid, presença) não pausa, e um resgate que ficou zera a contagem', () => {
  const ps = {};
  tick(ps, 0, 400, { spent: 300 });
  assert.equal(tick(ps, 2, 550), 'refunded');
  tick(ps, 4, 560, { spent: 300 });
  tick(ps, 20, 270, { spent: 200 });
  assert.equal(tick(ps, 22, 520), 'refunded');
});

test('salto depois de muito tempo sem ler o saldo não é julgado', () => {
  const ps = {};
  tick(ps, 0, 400, { spent: 300 });
  assert.equal(tick(ps, 12, 500), null);
});

test('leitura sem saldo não muda nada', () => {
  const ps = {};
  tick(ps, 0, 400, { spent: 300 });
  assert.equal(observe(ps, { error: 'sem resposta' }, T0 + 2 * MIN), null);
  assert.equal(tick(ps, 4, 400), 'refunded');
});
