// Simulação de dias de lives com relógio falso: lives.js, twitch.js e kick.js de verdade contra uma Twitch,
// uma Kick e um jogo de mentira. Confere o que não pode acontecer com os pontos do usuário.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const Module = require('module');
const MIN = 60 * 1000;
const COST = 300;

let now = 1_800_000_000_000;
const realNow = Date.now;
let seed = 1;
const rnd = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };

let world;
function newWorld(opts) {
  world = { balance: new Map(), chest: new Set(), redeems: [], opts, broken: new Set(), refunds: [], delay: 0 };
}
const key = (site, account, channel) => `${site}:${account}:${channel}`;
const bal = (k) => { if (!world.balance.has(k)) world.balance.set(k, 0); return world.balance.get(k); };
const give = (k, v) => world.balance.set(k, bal(k) + v);

// O jogo: se entregar, soma 1 h de bônus; se o canal estiver "quebrado", devolve os pontos 1 min depois.
function redeemed(site, account, channel) {
  const k = key(site, account, channel);
  give(k, -COST);
  const g = world.game.get(account);
  world.redeems.push({ at: now, site, account, channel, linked: g.linked[site], left: g.bonus[site].xp - now, broken: world.broken.has(k), reported: g.reportedAt });
  if (world.broken.has(k)) world.refunds.push({ at: now + MIN, k });
  else g.bonus[site].xp = Math.max(g.bonus[site].xp, now) + 60 * MIN;
}

const json = (body, status = 200) => ({ ok: status < 300, status, json: async () => body });
const sleep = async () => { for (let i = 0; i < world.delay; i++) await new Promise(setImmediate); };
async function fakeFetch(url, opts = {}) {
  await sleep();
  const account = String(opts.headers.Authorization || '').split(' ')[1];
  if (url.includes('gql.twitch.tv')) {
    const { query, variables } = JSON.parse(opts.body);
    if (query.includes('claimCommunityPoints(')) {
      const k = key('twitch', account, variables.i.channelID);
      world.chest.delete(k);
      give(k, 50);
      return json({ data: { claimCommunityPoints: { claim: { id: 'c' }, currentPoints: bal(k), error: null } } });
    }
    if (query.includes('redeemCommunityPointsCustomReward(')) {
      const k = key('twitch', account, variables.i.channelID);
      if (bal(k) < variables.i.cost) return json({ data: { redeemCommunityPointsCustomReward: { error: { code: 'NOT_ENOUGH_POINTS' } } } });
      redeemed('twitch', account, variables.i.channelID);
      return json({ data: { redeemCommunityPointsCustomReward: { redemption: { id: 'r' }, error: null } } });
    }
    const channel = variables.login;
    const k = key('twitch', account, channel);
    return json({ data: { currentUser: { id: account, login: account }, user: { id: channel, channel: {
      self: { communityPoints: { balance: bal(k), availableClaim: world.chest.has(k) ? { id: 'b' } : null } },
      communityPointsSettings: { customRewards: [{ id: 'x', title: 'Bônus XP PokeIdle', cost: COST, isEnabled: true, isInStock: true }] },
    } } } });
  }
  const m = /channels\/([^/]+)\/(points|rewards)(\/[^/]+\/redeem)?/.exec(url);
  const [, channel, what, post] = m;
  const k = key('kick', account, channel);
  if (post) {
    if (bal(k) < COST) return json({ message: 'sem pontos' }, 400);
    redeemed('kick', account, channel);
    return json({});
  }
  if (what === 'points') return json({ data: { points: bal(k) } });
  return json({ data: [{ id: 1, title: 'XP PokeIdle', cost: COST, is_enabled: true }] });
}

const page = vm.createContext({ fetch: fakeFetch, crypto: globalThis.crypto, console });
class FakeWindow {
  constructor() {
    this.webContents = {
      id: Math.random(), setFrameRate() {}, setAudioMuted() {}, setWindowOpenHandler() {}, once() {}, loadURL: async () => {}, reload() {},
      executeJavaScript: (code) => vm.runInContext(code, page),
    };
  }
  isDestroyed() { return false; }
  destroy() {}
  on() {}
}

const load = Module._load;
Module._load = function (name, ...rest) {
  if (name !== 'electron') return load.call(this, name, ...rest);
  return { BrowserWindow: FakeWindow, net: {}, session: { fromPartition: (p) => ({ cookies: { get: async () => [{ value: p }] } }) } };
};
Date.now = () => now;
let intervals = [];
globalThis.setInterval = (fn, ms) => intervals.push({ fn, ms });
const realTimeout = globalThis.setTimeout;
globalThis.setTimeout = (fn, ms) => realTimeout(fn, ms).unref();
const flush = async (n = 60) => { for (let i = 0; i < n; i++) await new Promise(setImmediate); };

const ACCOUNTS = ['c1', 'c2'];
const CHANNELS = { twitch: ['tw1', 'tw2'], kick: ['kk1', 'kk2'] };

async function simulate({ hours, when, raids = false, unlink = false, broken = [], silent = false, delay = 0, seedValue = 7 }) {
  seed = seedValue;
  newWorld({ when });
  world.delay = delay;
  for (const k of broken) world.broken.add(k);
  world.game = new Map(ACCOUNTS.map((a) => [a, { linked: { twitch: true, kick: true }, bonus: { twitch: { xp: 0, captura: 0, shiny: 0 }, kick: { xp: 0, captura: 0, shiny: 0 } }, reportedAt: 0, mute: 0 }]));
  const alerts = [];
  const opts = new Map(ACCOUNTS.map((a) => [a, { sites: { twitch: true, kick: true }, pinned: { twitch: [], kick: [] }, redeem: { on: true, reward: 'xp', pack: 'max', when } }]));
  const config = { data: { lives: { on: true, perSite: { twitch: 2, kick: 2 }, autoClaim: true, extras: { twitch: [], kick: [] } } }, livesFor: (id) => opts.get(id) };
  intervals = [];
  const lives = require('../src/lives.js').create({ config, partitionOf: (id) => id, accounts: () => ACCOUNTS.map((id) => ({ id, name: id, enabled: true })),
    pushState() {}, alert: (kind, id, title) => alerts.push({ at: now, title }) });
  await flush();
  lives.onOfficial({ twitch: CHANNELS.twitch.map((channel) => ({ channel, live: true, active: true })), kick: CHANNELS.kick.map((channel) => ({ channel, live: true, active: true })) });
  await flush();
  const points = intervals.find((i) => i.ms === 2 * MIN);

  const start = now;
  while (now - start < hours * 60 * MIN) {
    now += MIN;
    const minute = Math.round((now - start) / MIN);
    for (const site of ['twitch', 'kick']) {
      for (const a of ACCOUNTS) {
        for (const c of CHANNELS[site]) {
          const k = key(site, a, c);
          if (minute % 5 === 0) give(k, 10);
          if (site === 'twitch' && minute % 15 === 0) world.chest.add(k);
          if (raids && rnd() < 1 / 90) give(k, 250);
        }
      }
    }
    world.refunds = world.refunds.filter((r) => { if (r.at > now) return true; give(r.k, COST); return false; });
    for (const a of ACCOUNTS) {
      const g = world.game.get(a);
      if (unlink && rnd() < 1 / 120) g.linked.twitch = !g.linked.twitch;
      if (silent && rnd() < 1 / 100) g.mute = now + (3 + Math.floor(rnd() * 30)) * MIN;
      if (g.mute > now) continue;
      g.reportedAt = now;
      lives.onLinked(a, g.linked);
      lives.onBonus(a, JSON.parse(JSON.stringify(g.bonus)));
    }
    if (minute % 2 === 0) { points.fn(); await flush(delay ? 5 : 60); }
  }
  await flush(2000);
  return { redeems: world.redeems, alerts, start };
}

// Menor intervalo entre dois resgates do mesmo bônus (conta + site).
function closest(redeems) {
  const last = new Map();
  let min = Infinity;
  for (const r of redeems) {
    const k = `${r.account}:${r.site}`;
    if (last.has(k)) min = Math.min(min, r.at - last.get(k));
    last.set(k, r.at);
  }
  return min;
}

test('48 h gastando assim que dá: resgata nos dois sites, nada pausa com ganho normal', async () => {
  const r = await simulate({ hours: 48, when: 'always' });
  for (const site of ['twitch', 'kick']) assert.ok(r.redeems.some((x) => x.site === site), site);
  assert.deepEqual(r.alerts, []);
});

test('com raids, pausa falsa é rara', async () => {
  let pauses = 0;
  let redeems = 0;
  for (const seedValue of [3, 11, 29, 71, 131]) {
    const r = await simulate({ hours: 48, when: 'always', raids: true, seedValue });
    pauses += r.alerts.length;
    redeems += r.redeems.length;
  }
  assert.ok(pauses <= redeems / 50, `${pauses} pausas em ${redeems} resgates`);
});

test('só quando acabando: nunca gasta com bônus sobrando, sem relatório ou duas vezes seguidas', async () => {
  for (const seedValue of [5, 17, 43]) {
    const r = await simulate({ hours: 48, when: 'ending', raids: true, silent: true, seedValue });
    assert.ok(r.redeems.length > 20, `resgates: ${r.redeems.length}`);
    for (const x of r.redeems) {
      assert.ok(x.left < 30 * MIN, `gastou com ${x.left / MIN} min sobrando`);
      assert.ok(x.at - x.reported <= 2 * MIN, `gastou sem relatório havia ${(x.at - x.reported) / MIN} min`);
    }
    assert.ok(closest(r.redeems) >= 10 * MIN, `dois resgates a ${closest(r.redeems) / MIN} min`);
  }
});

test('conta desvinculada no jogo nunca gasta', async () => {
  for (const when of ['always', 'ending']) {
    const r = await simulate({ hours: 48, when, unlink: true, seedValue: 23 });
    assert.deepEqual(r.redeems.filter((x) => x.linked === false), []);
  }
});

test('canal que devolve os pontos é pausado, nos dois modos e nos dois sites', async () => {
  for (const when of ['always', 'ending']) {
    for (const site of ['twitch', 'kick']) {
      const broken = ACCOUNTS.flatMap((a) => CHANNELS[site].map((c) => key(site, a, c)));
      const r = await simulate({ hours: 12, when, broken });
      const mine = r.redeems.filter((x) => x.site === site);
      // 2 contas × 2 canais, 2 tentativas por pausa de 30 min: bem menos que uma a cada 2 min (1.440)
      assert.ok(r.alerts.some((x) => /pausado/.test(x.title)), `${when}/${site}: nunca pausou (${mine.length} resgates)`);
      assert.ok(mine.length <= 200, `${when}/${site}: ${mine.length} resgates devolvidos`);
    }
  }
});

test('ciclo lento não roda por cima do anterior (sem resgate em dobro)', async () => {
  const r = await simulate({ hours: 6, when: 'ending', delay: 40 });
  assert.ok(r.redeems.length > 0);
  assert.ok(closest(r.redeems) >= 10 * MIN, `dois resgates a ${closest(r.redeems) / MIN} min`);
});

// O lives.js é criado várias vezes e deixa promessas e players de mentira para trás: encerra o processo.
after(() => { realTimeout(() => process.exit(process.exitCode || 0), 200); });
