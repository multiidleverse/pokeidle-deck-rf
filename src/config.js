// Configuração do deck: um JSON na pasta de dados do app. Nada de tokens aqui.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const rule = (on, id, keep, below) => ({ on, id, keep, below });

function defaultRestock() {
  // Nasce desligada: gasta ouro de verdade.
  return {
    on: false,
    potions: rule(true, 0, 500, 100),
    revives: rule(true, 0, 50, 10),
    balls: rule(false, 0, 1000, 200),
    potionFirst: false,
    goldFloor: 0,
  };
}

function defaults() {
  return {
    accounts: [],
    removed: [],
    layout: 'auto', // auto | cols | rows | tabs
    focus: null,
    ultra: false,
    reduceMotion: false,
    echo: false,
    restock: {},
    // Avisos do Windows (cada um liga/desliga) e reconexão automática.
    alerts: { shinySeen: true, shiny: true, login: true, down: true, floor: true, livesLogin: true, livesStopped: true, prey: true,
      idle: true, stock: true, rare: true, market: true, update: true },
    reconnect: true,
    webhook: '', // avisos no Discord (o endereço vale como senha; fica só neste PC e no backup cifrado)
    idle: { minutes: 5, reload: false }, // hunt parada
    light: false, // contas fora da tela pausam as animações (medido: o jogo já gasta <1% de CPU por conta)
    // Bandeja: fechar a janela deixa o deck rodando; iniciar com o Windows abre escondido na bandeja.
    tray: { closeToTray: true, startWithWindows: false, told: false },
    lives: {
      on: false,
      perSite: { twitch: 2, kick: 2 },
      accounts: {}, // id → { twitch: bool, kick: bool }
      extras: { twitch: [], kick: [] },
      pinned: {}, // id → { twitch: [canal|null, ...], kick: [...] }
      autoClaim: true,
      autoRedeem: {}, // id → { on: false, reward: 'xp'|'capture'|'shiny', pack: 'max'|'min' }
    },
  };
}

function merge(base, over) {
  if (!over || typeof over !== 'object' || Array.isArray(base)) return over === undefined ? base : over;
  const out = { ...base };
  for (const k of Object.keys(over)) {
    out[k] = base && typeof base[k] === 'object' && base[k] !== null && !Array.isArray(base[k]) ? merge(base[k], over[k]) : over[k];
  }
  return out;
}

class Config {
  constructor(dir) {
    this.file = path.join(dir, 'deck.json');
    let saved = {};
    try { saved = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch { /* primeira vez */ }
    this.data = merge(defaults(), saved);
    this.timer = null;
  }
  save() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), 300);
  }
  flush() {
    clearTimeout(this.timer);
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2));
    fs.renameSync(tmp, this.file);
  }
  newAccount(name) {
    const id = crypto.randomUUID();
    const acc = { id, name: name || `Conta ${this.data.accounts.length + 1}`, enabled: true, muted: false, zoom: 1 };
    this.data.accounts.push(acc);
    this.data.restock[id] = defaultRestock();
    this.save();
    return acc;
  }
  restock(id) {
    if (!this.data.restock[id]) this.data.restock[id] = defaultRestock();
    return this.data.restock[id];
  }
  livesFor(id) {
    const l = this.data.lives;
    if (!l.accounts[id]) l.accounts[id] = { twitch: true, kick: true };
    if (!l.pinned[id]) l.pinned[id] = { twitch: [], kick: [] };
    if (!l.autoRedeem[id]) l.autoRedeem[id] = { on: false, reward: 'xp', pack: 'max', over: {} };
    return { sites: l.accounts[id], pinned: l.pinned[id], redeem: l.autoRedeem[id] };
  }
}

module.exports = { Config, defaultRestock };
