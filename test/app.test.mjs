// O app de ponta a ponta sem Electron: src/main.js e game/inject.js de verdade contra o jogo falso.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { start } from './fake-game.mjs';
import { install } from './fake-electron.mjs';

const require = createRequire(import.meta.url);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'deck-app-'));
const WEBHOOK_SECRET = 'segredo-do-webhook';
let game;
let origin;
let el;
let a;
let b;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 8000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`não aconteceu em ${ms} ms: ${fn}`);
    await sleep(50);
  }
}
const account = (id) => el.state().accounts.find((x) => x.id === id);
const emit = (who, k) => fetch(`${origin}/emit?who=${who}&k=${k}`).then((r) => r.status);
const hooks = () => fetch(`${origin}/webhook`).then((r) => r.json());

before(async () => {
  game = await start();
  origin = `http://127.0.0.1:${game.port}`;
  process.env.DECK_DATA_DIR = dir;
  process.env.DECK_GAME_URL = `${origin}/app`;
  process.env.DECK_WEBHOOK_TEST = `${origin}/webhook`;
  el = install({ dataDir: dir, gameUrl: `${origin}/app` });
  require('../src/main.js');
  await sleep(100);
  a = await el.act('add', 'Alfa');
  b = await el.act('add', 'Beta');
});

after(async () => {
  el.stop();
  await game.close?.();
  setTimeout(() => process.exit(process.exitCode || 0), 100);
});

test('contas conectam e o estado traz o bônus lido da página', async () => {
  await until(() => account(a).connected && account(b).connected);
  const badge = await until(() => account(a).bonus);
  assert.deepEqual(badge.map((x) => x.label), ['XP']);
  assert.match(badge[0].left, /^(1 h 59|2 h)$/);
});

test('webhook: recusa outro endereço, testa e recebe os avisos do jogo', async () => {
  assert.match((await el.act('setWebhook', 'https://example.com/x')).error, /não é um endereço/);
  assert.equal(await el.act('testWebhook'), 'cole o endereço do webhook primeiro');
  assert.deepEqual(await el.act('setWebhook', `${origin}/webhook?${WEBHOOK_SECRET}`), { ok: true });
  assert.equal(await el.act('testWebhook'), true);
  assert.equal(await emit(1, 'shiny'), 200);
  const got = await until(async () => { const h = await hooks(); return h.length >= 2 && h; });
  assert.match(got[1].content, /Shiny à vista em Alfa/);
  assert.deepEqual(got[1].allowed_mentions, { parse: [] });
  const state = JSON.stringify(el.state());
  assert.ok(!state.includes(WEBHOOK_SECRET), 'o endereço não vai para a interface');
  assert.equal(el.state().webhook.on, true);
});

test('backup: salva cifrado e restaura sem trocar login que funciona', async () => {
  const file = path.join(dir, 'teste.pdbackup');
  el.dialog.savePath = file;
  el.dialog.openPath = file;
  el.view(a).page.sandbox.localStorage.setItem('sessao', JSON.stringify({ nick: 'alfa', token: 'tok-alfa-123456' }));
  el.view(a).page.sandbox.localStorage.setItem('id-dispositivo', 'dispositivo-alfa-1');
  await el.partition(`persist:acc-${a}`).cookies.set({ name: 'auth-token', value: 'twitch-alfa', domain: '.twitch.tv' });
  await el.act('setAlerts', { shiny: false });

  assert.match((await el.act('backupSave', 'curta')).error, /8 caracteres/);
  const saved = await el.act('backupSave', 'senha-de-teste');
  assert.deepEqual([saved.ok, saved.accounts, saved.missing], [true, 2, ['Beta']]);
  const raw = fs.readFileSync(file, 'utf8');
  for (const secret of ['tok-alfa', 'twitch-alfa', WEBHOOK_SECRET, 'Alfa']) assert.ok(!raw.includes(secret), secret);

  // conta conectada e site já logado: nada é trocado
  el.view(a).page.sandbox.localStorage.setItem('sessao', JSON.stringify({ nick: 'alfa', token: 'tok-mais-novo-999' }));
  await el.partition(`persist:acc-${a}`).cookies.set({ name: 'auth-token', value: 'twitch-novo', domain: '.twitch.tv' });
  await el.act('setAlerts', { shiny: true });
  await el.act('rename', a, 'Outro nome');
  assert.match((await el.act('backupRestore', 'senha-errada')).error, /senha errada/);
  const kept = await el.act('backupRestore', 'senha-de-teste');
  assert.equal(kept.ok, true);
  assert.deepEqual(kept.kept, ['Alfa', 'Beta']); // as duas estavam conectadas
  assert.equal(account(a).name, 'Alfa');
  assert.equal(el.state().alerts.shiny, false);
  assert.match(el.view(a).page.sandbox.localStorage.getItem('sessao'), /tok-mais-novo/);
  assert.equal(el.partition(`persist:acc-${a}`).jar.find((c) => c.name === 'auth-token').value, 'twitch-novo');
  assert.ok(fs.readdirSync(dir).some((f) => /^deck\.json\.antes-da-restauracao-\d{14}$/.test(f)));
});

test('backup: conta apagada volta com os logins', async () => {
  await el.act('remove', a);
  await el.act('forget', a);
  assert.equal(account(a), undefined);
  const r = await el.act('backupRestore', 'senha-de-teste');
  assert.equal(r.ok, true);
  assert.equal(account(a).name, 'Alfa');
  const token = await until(() => /tok-alfa-123456/.test(el.partition(`persist:acc-${a}`).storage.get('sessao') || ''));
  assert.ok(token);
  assert.equal(el.partition(`persist:acc-${a}`).storage.get('id-dispositivo'), 'dispositivo-alfa-1');
  assert.equal(el.partition(`persist:acc-${a}`).jar.find((c) => c.name === 'auth-token').value, 'twitch-alfa');
  await until(() => account(a).connected);
});

test('restaurar não troca o login de conta desligada', async () => {
  const storage = el.partition(`persist:acc-${a}`).storage;
  storage.set('sessao', JSON.stringify({ nick: 'alfa', token: 'tok-ainda-valido' }));
  await el.act('toggleEnabled', a);
  await el.act('backupRestore', 'senha-de-teste');
  assert.equal(account(a).enabled, false, 'continua desligada');
  await el.act('toggleEnabled', a);
  const r = await el.act('backupRestore', 'senha-de-teste');
  assert.ok(r.kept.includes('Alfa'));
  assert.match(storage.get('sessao'), /tok-ainda-valido/);
  await until(() => account(a).connected);
});

test('conta fora do jogo não mostra o bônus antigo', async () => {
  await until(() => account(a).bonus);
  const who = Number(/(\d+)$/.exec(account(a).nick)[1]);
  assert.equal(await emit(who, 'close&code=4001'), 200);
  await until(() => !account(a).connected);
  assert.equal(account(a).bonus, null);
});

test('pausar as lives aparece no estado e volta', async () => {
  const config = await el.act('lives', 'getConfig');
  await el.act('lives', 'setConfig', { ...config, on: true });
  await el.act('lives', 'pause', 60);
  assert.ok(account(a).lives.paused > Date.now() + 59 * 60 * 1000);
  await el.act('lives', 'pause', 0);
  assert.ok(account(a).lives.twitch);
  await el.act('lives', 'setConfig', { ...config, on: false });
});

test('nada saiu para a internet', () => {
  assert.deepEqual(el.log.external, []);
  assert.deepEqual(el.log.fetched.filter((u) => !u.startsWith(origin) && !/github\.com|twitch\.tv|kick\.com/.test(u)), []);
});
