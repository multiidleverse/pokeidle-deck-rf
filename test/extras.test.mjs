import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
const bonus = require('../src/bonus.js');
const webhook = require('../src/webhook.js');
const backup = require('../src/backup.js');

const NOW = 1_800_000_000_000;
const MIN = 60 * 1000;

test('bônus: resumo do cabeçalho e "acabando"', () => {
  const b = { twitch: { xp: NOW + 130 * MIN, captura: NOW - MIN, shiny: 0 }, kick: { xp: NOW + 10 * MIN, captura: 0, shiny: 0 } };
  const s = bonus.summary(b, NOW);
  assert.deepEqual(s.map((x) => [x.label, x.left]), [['XP', '2 h 10']]);
  assert.deepEqual(s[0].detail, ['Twitch XP: acaba em 2 h 10', 'Kick XP: acaba em 10 min']);
  assert.equal(bonus.summary(null, NOW), null);
  assert.equal(bonus.ending(b, 'twitch', 'xp', NOW), 'no');
  assert.equal(bonus.ending(b, 'kick', 'xp', NOW), 'yes');
  assert.equal(bonus.ending(b, 'twitch', 'capture', NOW), 'yes');
  assert.equal(bonus.ending({ twitch: null }, 'twitch', 'xp', NOW), 'unknown');
});

test('inject.js: site sem "bonus" é zero; sem o site, não se sabe', () => {
  const source = readFileSync(new URL('../game/inject.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const fn = /  function bonuses\(\) \{[\s\S]*?\n  \}\n/.exec(source)[0];
  const read = (acc) => new Function('acc', `${fn}; return bonuses();`)(acc);
  assert.deepEqual(read({ twitch: { vinculado: true }, kick: { bonus: { captura: 5 } } }), { twitch: { xp: 0, captura: 0, shiny: 0 }, kick: { xp: 0, captura: 5, shiny: 0 } });
  assert.deepEqual(read({}), { twitch: null, kick: null });
  assert.equal(read(null), null);
});

test('webhook: só endereço do Discord, sem menções, erro sem o endereço', async () => {
  const url = 'https://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz-_0123';
  assert.ok(webhook.valid(url));
  for (const bad of ['http://discord.com/api/webhooks/1/x', 'https://discord.com.evil.io/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz', 'https://example.com/', '']) assert.ok(!webhook.valid(bad), bad);
  assert.deepEqual(webhook.payload('@everyone', 'x').allowed_mentions, { parse: [] });
  assert.equal(await webhook.send(async () => ({ ok: true }), url, 't', 'b'), true);
  const fail = await webhook.send(async () => { throw new Error(url); }, url, 't', 'b');
  assert.ok(!fail.includes('webhooks/'), fail);
  assert.match(await webhook.send(async () => ({ ok: false, status: 404 }), url, 't', 'b'), /não reconhece/);
  const waits = [];
  const replies = [{ ok: false, status: 429, headers: { get: () => '3' } }, { ok: true }];
  assert.equal(await webhook.send(async () => replies.shift(), url, 't', 'b', async (ms) => waits.push(ms)), true);
  assert.deepEqual(waits, [3000]);
});

const id = (n) => `${n}${n}${n}${n}${n}${n}${n}${n}-1111-1111-1111-111111111111`;
const empty = () => ({ accounts: [], removed: [], restock: {}, lives: { on: false, perSite: {}, accounts: {}, pinned: {}, autoRedeem: {}, extras: {} }, tray: {} });

test('backup: abre só com a senha certa e não aceita arquivo alterado', () => {
  const data = { config: { ...empty(), accounts: [{ id: id(1), name: 'A' }] }, sessions: { [id(1)]: { game: { sessao: 'segredo-do-jogo' } } } };
  const file = backup.seal(data, 'senha-boa-123');
  assert.ok(!file.includes('segredo-do-jogo'));
  assert.deepEqual(backup.open(file, 'senha-boa-123').sessions, data.sessions);
  assert.throws(() => backup.open(file, 'senha-errada'), /senha errada/);
  const j = JSON.parse(file);
  j.data = (j.data[0] === 'A' ? 'B' : 'A') + j.data.slice(1);
  assert.throws(() => backup.open(JSON.stringify(j), 'senha-boa-123'), /senha errada ou arquivo alterado/);
  assert.throws(() => backup.open('{}', 'x'), /não é um backup/);
  assert.throws(() => backup.open(backup.seal({ config: { accounts: [{ id: '../x', name: 'a' }] }, sessions: {} }, 'senha-boa-123'), 'senha-boa-123'), /não confere/);
});

test('backup: junta sem apagar conta e sem passar de 4', () => {
  const current = { ...empty(), accounts: [{ id: id(9), name: 'nova' }] };
  const saved = { ...empty(), accounts: [1, 2, 3, 4].map((n) => ({ id: id(n), name: `c${n}` })), restock: { [id(1)]: { on: true } }, webhook: 'w' };
  const r = backup.merge(current, saved);
  assert.deepEqual(current.accounts.map((a) => a.name), ['nova', 'c1', 'c2', 'c3']);
  assert.deepEqual(r.skipped, ['c4']);
  assert.equal(current.restock[id(1)].on, true);
  assert.equal(current.webhook, 'w');
  current.accounts.find((a) => a.id === id(1)).enabled = true;
  backup.merge(current, { ...saved, accounts: [{ id: id(1), name: 'c1', enabled: false }] });
  assert.equal(current.accounts.find((a) => a.id === id(1)).enabled, true, 'restaurar não desliga conta ligada');
});
