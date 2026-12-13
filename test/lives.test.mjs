// O resgate de ponta a ponta sem Electron nem Twitch: lives.js de verdade, game/twitch.js de verdade,
// com janelas, cookies e a API da Twitch de mentira, e o relógio adiantado à mão.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const Module = require('module');

const twitch = { balance: 400, chest: false, redeemed: 0, refunds: false };
const reply = (data) => ({ ok: true, json: async () => ({ data }) });
async function fakeFetch(url, opts) {
  const { query, variables } = JSON.parse(opts.body);
  if (query.includes('claimCommunityPoints(')) {
    twitch.chest = false;
    twitch.balance += 50;
    return reply({ claimCommunityPoints: { claim: { id: 'c' }, currentPoints: twitch.balance, error: null } });
  }
  if (query.includes('redeemCommunityPointsCustomReward(')) {
    twitch.redeemed++;
    if (!twitch.refunds) twitch.balance -= variables.i.cost;
    return reply({ redeemCommunityPointsCustomReward: { redemption: { id: 'r' }, error: null } });
  }
  return reply({ currentUser: { id: '1', login: 'eu' }, user: { id: '9', channel: {
    self: { communityPoints: { balance: twitch.balance, availableClaim: twitch.chest ? { id: 'b' } : null } },
    communityPointsSettings: { customRewards: [{ id: 'x', title: 'Bônus +15% XP PokeIdle', prompt: null, cost: 300, isEnabled: true, isPaused: false, isInStock: true, cooldownExpiresAt: null }] },
  } } });
}

let windowsMade = 0;
class FakeWindow {
  constructor() {
    windowsMade++;
    this.webContents = {
      id: 1, setFrameRate() {}, setAudioMuted() {}, setWindowOpenHandler() {}, once() {}, loadURL: async () => {},
      executeJavaScript: (code) => vm.runInNewContext(code, { fetch: fakeFetch, crypto: globalThis.crypto, console }),
    };
  }
  isDestroyed() { return false; }
  destroy() {}
  on() {}
}

const load = Module._load;
Module._load = function (name, ...rest) {
  if (name !== 'electron') return load.call(this, name, ...rest);
  return { BrowserWindow: FakeWindow, net: {}, session: { fromPartition: () => ({ cookies: { get: async () => [{ value: 'x' }] } }) } };
};

let now = 1_800_000_000_000;
Date.now = () => now;
const intervals = [];
globalThis.setInterval = (fn, ms) => intervals.push({ fn, ms });
const realTimeout = globalThis.setTimeout;
globalThis.setTimeout = (fn, ms) => realTimeout(fn, ms).unref();

const flush = async () => { for (let i = 0; i < 20; i++) await new Promise(setImmediate); };

test('resgate: ganho normal não para, sem vínculo não gasta, duas devoluções pausam', async () => {
  const alerts = [];
  const opts = { sites: { twitch: true, kick: false }, pinned: { twitch: [], kick: [] }, redeem: { on: true, reward: 'xp', pack: 'max' } };
  const config = { data: { lives: { on: true, perSite: { twitch: 1, kick: 0 }, autoClaim: true, extras: { twitch: [], kick: [] } } }, livesFor: () => opts };
  const lives = require('../src/lives.js').create({ config, partitionOf: (id) => id, accounts: () => [{ id: 'a', name: 'A', enabled: true }],
    pushState() {}, alert: (kind, id, title) => alerts.push(title) });
  await flush();
  lives.onOfficial({ twitch: [{ channel: 'canal', live: true, active: true }], kick: [] });
  const points = intervals.find((i) => i.ms === 2 * 60 * 1000);
  const after = async (min) => { now += min * 60 * 1000; points.fn(); await flush(); };
  const why = () => lives.summary('a').twitch.stopped;

  await after(2);
  assert.equal(twitch.redeemed, 1);
  assert.equal(twitch.balance, 100);

  // 28 min assistindo: +10 a cada 5 min e dois baús, o bastante para a regra antiga desligar tudo.
  for (let min = 2; min <= 28; min += 2) {
    if ([6, 10, 16, 20, 26].includes(min)) twitch.balance += 10;
    if (min === 12 || min === 28) twitch.chest = true;
    await after(2);
  }
  assert.equal(why(), null);
  assert.deepEqual(alerts, []);
  twitch.balance = 320;
  await after(2);
  assert.equal(twitch.redeemed, 2, 'continua resgatando');

  lives.onLinked('a', { twitch: false, kick: null });
  twitch.balance = 900;
  await after(10);
  assert.equal(twitch.redeemed, 2, 'sem vínculo não gasta');
  assert.match(why(), /não está vinculada/);
  assert.equal(alerts.length, 1);

  lives.onLinked('a', { twitch: true, kick: null });
  twitch.refunds = true; // o jogo devolve na hora: o saldo volta a ser o de antes
  twitch.balance = 400;
  await after(40);
  assert.equal(twitch.redeemed, 3);
  // Resgate "devolvido": o saldo lido continua igual ao de antes, um salto do preço inteiro.
  await after(2);
  assert.equal(twitch.redeemed, 4, 'uma devolução só ainda tenta');
  await after(2);
  assert.equal(twitch.redeemed, 4, 'na segunda não gasta');
  assert.match(why(), /voltaram duas vezes em canal/);

  twitch.refunds = false;
  await after(32);
  assert.equal(twitch.redeemed, 5, 'volta a tentar sozinho');
});

test('só quando o bônus estiver acabando, e a pausa', async () => {
  Object.assign(twitch, { balance: 900, chest: false, redeemed: 0, refunds: false });
  const opts = { sites: { twitch: true, kick: false }, pinned: { twitch: [], kick: [] }, redeem: { on: true, reward: 'xp', pack: 'max', when: 'ending' } };
  const config = { data: { lives: { on: true, perSite: { twitch: 2, kick: 0 }, autoClaim: true, extras: { twitch: [], kick: [] } } }, livesFor: () => opts };
  intervals.length = 0;
  const lives = require('../src/lives.js').create({ config, partitionOf: (id) => id, accounts: () => [{ id: 'a', name: 'A', enabled: true }],
    pushState() {}, alert() {} });
  await flush();
  lives.onOfficial({ twitch: [{ channel: 'um', live: true, active: true }, { channel: 'dois', live: true, active: true }], kick: [] });
  const points = intervals.find((i) => i.ms === 2 * 60 * 1000);
  let until = null; // fim do bônus de XP que o jogo informa; null = sem relatório
  const report = () => lives.onBonus('a', until == null ? null : { twitch: { xp: until, captura: 0, shiny: 0 }, kick: null });
  const after = async (min, silent) => { now += min * 60 * 1000; if (!silent) report(); points.fn(); await flush(); };
  const bonus = (left) => { until = now + left * 60 * 1000; report(); };

  await after(2);
  assert.equal(twitch.redeemed, 0, 'sem saber o tempo do bônus, não gasta');
  assert.match(lives.summary('a').twitch.stopped, /não informou/);
  bonus(120);
  await after(2);
  assert.equal(twitch.redeemed, 0, 'ainda falta muito');
  bonus(10);
  await after(2);
  assert.equal(twitch.redeemed, 1, 'acabando: um resgate só, mesmo com dois canais');
  await after(2);
  assert.equal(twitch.redeemed, 1, 'espera o jogo mostrar o bônus');
  await after(10);
  assert.equal(twitch.redeemed, 2, 'se o jogo não mostrar em 10 min, tenta de novo');
  await after(12, true);
  assert.equal(twitch.redeemed, 2, 'sem relatório recente do jogo, não gasta');

  lives.action('pause', 60);
  assert.deepEqual(Object.keys(lives.summary('a')), ['paused']);
  assert.equal(lives._debug.slots.size, 0);
  lives.action('pause', 0);
  assert.ok(lives.summary('a').twitch);
});

test('os players são reabertos de tempos em tempos e quando a memória do deck passa do limite', async () => {
  const opts = { sites: { twitch: true, kick: false }, pinned: { twitch: [], kick: [] }, redeem: { on: false } };
  const config = { data: { lives: { on: true, perSite: { twitch: 2, kick: 0 }, autoClaim: true, extras: { twitch: [], kick: [] } } }, livesFor: () => opts };
  intervals.length = 0;
  const lives = require('../src/lives.js').create({ config, partitionOf: (id) => id, accounts: () => [{ id: 'a', name: 'A', enabled: true }],
    pushState() {}, alert() {} });
  await flush();
  lives.onOfficial({ twitch: [{ channel: 'um', live: true, active: true }, { channel: 'dois', live: true, active: true }], kick: [] });
  const base = windowsMade;
  assert.equal(lives.recycle(false), 0, 'recém-abertos: nada a reabrir');
  now += 50 * 60 * 1000;
  assert.equal(lives.recycle(false), 0, 'antes de 60 min: nada a reabrir');
  now += 50 * 60 * 1000; // 100 min: passou do máximo (90)
  assert.equal(lives.recycle(false), 2, 'depois de 90 min: reabre os dois');
  assert.equal(windowsMade, base + 2);
  assert.equal(lives.recycle(false), 0, 'recém-reabertos: nada a reabrir');
  assert.equal(lives.recycle(true), 2, 'memória alta: reabre todos na hora');
  assert.equal(windowsMade, base + 4);
  assert.equal(lives._debug.slots.get('a').twitch[0].channel, 'um', 'o canal continua o mesmo');
});
