import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const { create, verdict, CEILING_MB } = createRequire(import.meta.url)('../src/memguard.js');

// Simula o relógio: cada "minuto" avança 60 s e roda a checagem.
function setup(opts = {}) {
  const s = { mb: 4000, free: 6900, t: 0, recycled: 0, warns: [] };
  s.check = create({
    memoryMB: () => s.mb, freeMB: () => s.free, recycle: () => ++s.recycled,
    warn: (mb, n, why) => s.warns.push(why), now: () => s.t, ...opts,
  });
  s.minutes = (n) => { for (let i = 0; i < n; i++) { s.t += 60 * 1000; s.check(); } };
  return s;
}

test('verdict: teto, crescimento, sistema e normal', () => {
  assert.equal(verdict({ mb: CEILING_MB, free: 8000, base: null }), 'teto');
  assert.equal(verdict({ mb: 3100, free: 6900, base: 3000 }), null);
  assert.equal(verdict({ mb: 5100, free: 8000, base: 3000 }), 'cresceu');
  assert.equal(verdict({ mb: 4100, free: 800, base: 3000 }), 'sistema');
  assert.equal(verdict({ mb: 3300, free: 800, base: 3000 }), null, 'RAM baixa mas o deck não cresceu: reabrir não ajuda');
  assert.equal(verdict({ mb: 3500, free: 800, base: null }), 'sistema');
  assert.equal(verdict({ mb: 2500, free: 800, base: null }), null);
  assert.equal(verdict({ mb: 5000, free: null, base: null, ceiling: 4000 }), 'teto', 'teto configurável');
});

test('uso normal por horas não reabre nada, mesmo alto (base alta de 4 contas + 8 players)', () => {
  const s = setup();
  s.mb = 4800;
  s.minutes(300);
  assert.equal(s.recycled, 0);
  assert.equal(s.check.info().base, 4800, 'base medida depois do assentamento');
});

test('pico curto não conta', () => {
  const s = setup();
  s.minutes(15);
  s.mb = 7000; s.minutes(2);
  s.mb = 4000; s.minutes(1);
  s.mb = 7000; s.minutes(2);
  assert.equal(s.recycled, 0);
});

test('crescimento sobre a base reabre, remede a base e respeita o intervalo mínimo', () => {
  const s = setup();
  s.minutes(15); // base = 4000
  s.mb = 6100; // base + 2100, abaixo do teto de 6144
  s.minutes(3);
  assert.equal(s.recycled, 1);
  assert.deepEqual(s.warns, ['cresceu']);
  s.mb = 6100; // a reabertura não resolveu
  s.minutes(29);
  assert.equal(s.recycled, 1, 'no máximo uma vez a cada 30 min');
  assert.equal(s.check.info().base, 6100, 'base remedida depois da reabertura (o teto absoluto continua valendo)');
  s.mb = 6200; s.minutes(10);
  assert.equal(s.recycled, 2, 'passou do teto de 6144: age de novo, mas só depois do intervalo');
});

test('RAM livre baixa com o deck crescido reabre; sem crescimento não', () => {
  const s = setup();
  s.minutes(15);
  s.free = 700; s.mb = 4300;
  s.minutes(60);
  assert.equal(s.recycled, 0);
  s.mb = 5100;
  s.minutes(3);
  assert.deepEqual(s.warns, ['sistema']);
});

test('teto absoluto vale antes da base e DECK_MEM_MB (limit) o substitui', () => {
  const s = setup({ limit: 5000 });
  s.mb = 5200;
  s.minutes(3); // dentro do tempo de assentamento
  assert.deepEqual(s.warns, ['teto']);
  assert.equal(s.check.info().events.length, 1);
  assert.equal(s.check.info().events[0].reason, 'teto');
});

test('leitura zerada (falha de medição) é ignorada e eventos ficam em info() para o diag', () => {
  const s = setup();
  s.mb = 0;
  s.minutes(30);
  assert.equal(s.recycled, 0);
  assert.equal(s.check.info().base, null);
  s.mb = 7000;
  s.minutes(3);
  const info = s.check.info();
  assert.equal(info.events[0].recycled, 1);
  assert.equal(info.events[0].mb, 7000);
});