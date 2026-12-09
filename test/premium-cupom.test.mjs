import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const { create } = createRequire(import.meta.url)('../src/premium.js');

// Servidor do Premium de mentira: registra o que o deck manda e responde o que o teste combinou.
function setup(answers = {}) {
  const sent = [];
  const opened = [];
  const fetch = async (url, init) => {
    const route = new URL(url).pathname;
    const body = JSON.parse(init.body);
    sent.push({ route, body });
    const a = answers[route] || { status: 200, body: {} };
    return { status: a.status, json: async () => a.body };
  };
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'premium-cupom-'));
  const p = create({ dataDir, fetch, isPackaged: false, onChange: () => {}, openUrl: (u) => opened.push(u), poll: 3600 * 1000 });
  return { p, sent, opened, done: () => { p.logout(); fs.rmSync(dataDir, { recursive: true, force: true }); } };
}

const using = async (answers, fn) => {
  const t = setup(answers);
  try { await fn(t); } finally { t.done(); }
};

test('checkout manda o cupom junto com o e-mail', () => using({ '/v1/checkout': { status: 200, body: { url: 'https://mp.test/pay', key: 'MIV-AAAA-BBBB-CCCC-DDDD', price: 8.91, coupon: 'LAIONGG' } } }, async (t) => {
  const r = await t.p.checkout('fulano@exemplo.com', ' laiongg ');
  assert.equal(r.ok, true);
  assert.deepEqual(t.sent[0], { route: '/v1/checkout', body: { email: 'fulano@exemplo.com', coupon: 'laiongg' } });
  assert.deepEqual(t.opened, ['https://mp.test/pay']);
}));

test('sem cupom, o pedido segue como antes', () => using({ '/v1/checkout': { status: 200, body: { url: 'https://mp.test/pay', key: 'MIV-AAAA-BBBB-CCCC-DDDD' } } }, async (t) => {
  await t.p.checkout('fulano@exemplo.com', '   ');
  assert.deepEqual(t.sent[0].body, { email: 'fulano@exemplo.com' });
}));

test('cupom recusado pelo servidor: não abre o Pix e explica', () => using({ '/v1/checkout': { status: 409, body: { error: 'coupon_invalid' } } }, async (t) => {
  const r = await t.p.checkout('fulano@exemplo.com', 'ERRADO');
  assert.match(r.error, /cupom/i);
  assert.deepEqual(t.opened, [], 'nada foi aberto: o comprador escolhe apagar o cupom e pagar o preço cheio');
}));

test('pré-visualização do cupom: preço com desconto ou erro genérico', async () => {
  await using({ '/v1/coupon': { status: 200, body: { valid: true, code: 'LAIONGG', price: 8.91, original: 9.9, discountPct: 10 } } }, async (t) => {
    const r = await t.p.coupon(' laiongg ', 'fulano@exemplo.com');
    assert.deepEqual([r.ok, r.price, r.original, r.code], [true, 8.91, 9.9, 'LAIONGG']);
    assert.deepEqual(t.sent[0], { route: '/v1/coupon', body: { code: 'laiongg', email: 'fulano@exemplo.com' } });
  });
  await using({ '/v1/coupon': { status: 200, body: { valid: false } } }, async (t) => {
    assert.match((await t.p.coupon('X', 'fulano@exemplo.com')).error, /cupom/i);
  });
  await using({}, async (t) => {
    assert.match((await t.p.coupon('', 'a@b.co')).error, /código/i);
    assert.equal(t.sent.length, 0, 'código vazio nem chama o servidor');
  });
});
