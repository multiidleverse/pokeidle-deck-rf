import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const { create, LIMIT_MB } = createRequire(import.meta.url)('../src/memguard.js');

test('guarda de memória: ignora o uso normal e picos, e não reabre os players sem parar', () => {
  let mb = 4900; // medido com 4 contas e 8 players recém-abertos
  let t = 0;
  let recycled = 0;
  const check = create({ memoryMB: () => mb, recycle: () => ++recycled, warn() {}, now: () => t });
  const minutes = (n) => { for (let i = 0; i < n; i++) { t += 60 * 1000; check(); } };

  minutes(120);
  assert.equal(recycled, 0, 'uso normal não reabre nada');
  mb = LIMIT_MB + 500;
  minutes(2);
  mb = 4900;
  minutes(1);
  assert.equal(recycled, 0, 'pico curto não conta');
  mb = LIMIT_MB + 500;
  minutes(3);
  assert.equal(recycled, 1);
  minutes(29);
  assert.equal(recycled, 1, 'no máximo uma vez a cada 30 min');
  minutes(5);
  assert.equal(recycled, 2);
});
