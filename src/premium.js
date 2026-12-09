// MultiIdleVerse Premium no deck: assinatura (Pix pelo Mercado Pago), chave da licença, token e módulo fechado.
//
// Assinar: o deck pede ao servidor um checkout (página do Mercado Pago, só Pix) e recebe a chave da licença
// (MIV-…). Quando o Pix cai, a chave passa a ativar: o deck tenta sozinho enquanto espera. A mesma chave ativa
// o 2º PC. Cada Pix vale 30 dias; perto de vencer, o painel oferece "Renovar com Pix".
//
// O token (assinado pelo servidor, Ed25519) prende a licença a este PC e vale 72 h: renovamos uma vez por dia.
// O módulo vem do servidor só com token válido e fica em memória (nunca em disco). Sem ele o deck continua
// grátis; só a recompra automática para.
//
// premium.json guarda: o id deste PC, o token, a chave e o e-mail (para mostrar). Nada disso vai para log.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');

const SERVER = 'https://multiidleverse-premium.multiidleverse-premium.workers.dev';
const PUBLIC_KEY = 'pPr0gPSDxw7thiguPigCi-31Ztr7EciS8rBDlLDfvwg';
const MODULE = 'pokeidle-deck';
const RENEW_BEFORE = 48 * 3600 * 1000; // token com menos de 48 h: renova
const RETRY = 10 * 60 * 1000;
const RENEW_WARN = 5 * 24 * 3600 * 1000; // faltando 5 dias, o painel oferece renovar
const WAIT_PAY = 30 * 60 * 1000; // depois de abrir o checkout, tenta ativar por 30 min
const KEY_RE = /^MIV(-[A-Z2-9]{4}){4}$/;

function create({ dataDir, fetch, isPackaged, onChange, openUrl, poll = 15000 }) {
  const file = path.join(dataDir, 'premium.json');
  const server = (!isPackaged && process.env.DECK_PREMIUM_URL) || SERVER; // outro servidor só fora do app instalado (testes)
  const devFile = !isPackaged && process.env.DECK_PREMIUM_FILE ? path.resolve(process.env.DECK_PREMIUM_FILE) : null;
  let data = { device: null, token: null, key: null, email: null, paidUntil: null };
  try { Object.assign(data, JSON.parse(fs.readFileSync(file, 'utf8'))); } catch { /* primeiro uso */ }
  if (!data.device) { data.device = crypto.randomBytes(16).toString('hex'); save(); }
  let claims = null; // conteúdo do token conferido
  let source = null; // módulo em memória
  let error = null;
  let busy = false;
  let timer = null;
  let waiting = null; // { until, timer } enquanto espera o Pix cair
  let devices = null; // PCs em uso, quando a ativação esbarra no limite

  function save() {
    try { fs.writeFileSync(file, JSON.stringify(data)); } catch { /* disco cheio: segue em memória */ }
  }

  const pub = crypto.createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: PUBLIC_KEY }, format: 'jwk' });
  function check(token) {
    const [body, sig] = String(token || '').split('.');
    if (!body || !sig) return null;
    try {
      if (!crypto.verify(null, Buffer.from(body), pub, Buffer.from(sig, 'base64url'))) return null;
      const p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
      return p && p.d === data.device ? p : null;
    } catch {
      return null;
    }
  }

  const strip = (s) => String(s).replace(/^\s*\/\/.*$/gm, '').trim().replace(/;\s*$/, '');

  async function post(route, body) {
    const r = await fetch(server + route, { method: 'POST', headers: { 'content-type': 'application/json', 'User-Agent': 'multiidleverse-deck' }, body: JSON.stringify(body) });
    let j = null;
    try { j = await r.json(); } catch { /* resposta vazia */ }
    return { status: r.status, body: j || {} };
  }

  function setSource(src) {
    const was = source;
    source = src;
    if (was !== src) onChange(source);
  }

  async function loadModule() {
    if (devFile) { setSource(strip(fs.readFileSync(devFile, 'utf8'))); return; }
    const r = await fetch(`${server}/v1/module/${MODULE}`, { headers: { authorization: 'Bearer ' + data.token, 'User-Agent': 'multiidleverse-deck' } });
    if (r.status === 401) throw Object.assign(new Error('licença recusada'), { code: 'invalid' });
    if (!r.ok) throw new Error('servidor do Premium respondeu ' + r.status);
    const text = await r.text();
    if (!/^\s*(\/\/.*\r?\n\s*)*\(function/.test(text)) throw new Error('módulo inválido');
    setSource(strip(text));
  }

  function accept(r) {
    const p = check(r.token);
    if (!p) throw new Error('token inválido');
    data.token = r.token;
    data.paidUntil = r.paidUntil || null;
    if (r.key) data.key = r.key;
    claims = p;
    save();
  }

  function drop(why) {
    data.token = null;
    claims = null;
    error = why || null;
    save();
    setSource(null);
  }

  function reason(b) {
    switch (b && b.error) {
      case 'invalid': return 'chave não encontrada: confira a chave MIV-…';
      case 'unpaid': return b.paidUntil ? 'a assinatura venceu: renove com Pix' : 'o Pix ainda não foi confirmado';
      case 'revoked': return 'licença cancelada ou bloqueada: fale com o suporte';
      case 'released': return 'este PC foi liberado em outro PC';
      case 'limit': return `a licença já está em ${b.max} PCs: libere um para usar este`;
      case 'bad_email': return 'confira o e-mail';
      case 'coupon_invalid': return 'cupom inválido ou já usado (vale só na 1ª compra): apague o código para pagar o preço cheio';
      case 'not_configured': return 'as assinaturas ainda não abriram';
      default: return 'o servidor do Premium recusou';
    }
  }

  async function refresh() {
    if (!data.token) return;
    const r = await post('/v1/refresh', { token: data.token });
    if (r.status === 200 && r.body.token) { accept(r.body); return; }
    if (r.status === 402 || r.status === 403) drop(reason(r.body));
    else throw new Error('servidor do Premium respondeu ' + r.status);
  }

  // Ao abrir, a cada 6 h e sob demanda: renova o token se faltar pouco e garante o módulo carregado.
  async function sync(force) {
    if (busy) return;
    busy = true;
    clearTimeout(timer);
    try {
      if (devFile) { await loadModule(); error = null; return; }
      if (!data.token) return;
      claims = check(data.token);
      if (!claims) { drop('licença deste PC não confere: ative de novo'); return; }
      if (force || claims.exp - Date.now() < RENEW_BEFORE) {
        try { await refresh(); } catch (e) { if (!(claims && claims.exp > Date.now())) throw e; }
      }
      if (!data.token) return;
      if (!source) await loadModule();
      error = null;
    } catch (e) {
      if (e.code === 'invalid') drop('licença recusada: ative de novo');
      else {
        error = 'sem contato com o servidor do Premium (' + e.message + '); tento de novo em 10 min';
        if (!(claims && claims.exp > Date.now())) setSource(null); // token vencido: sem Premium até o servidor responder
      }
    } finally {
      busy = false;
      timer = setTimeout(sync, error ? RETRY : 6 * 3600 * 1000);
      onChange(source, true);
    }
  }

  async function activate(key) {
    key = String(key || data.key || '').trim().toUpperCase().replace(/\s+/g, '');
    if (!KEY_RE.test(key)) return { error: 'a chave tem o formato MIV-XXXX-XXXX-XXXX-XXXX' };
    let r;
    try {
      r = await post('/v1/activate', { key, device: data.device, name: os.hostname().slice(0, 40) });
    } catch {
      return { error: 'sem contato com o servidor do Premium' };
    }
    data.key = key;
    save();
    devices = null;
    if (r.status === 409) { devices = (r.body.devices || []).map((d) => ({ id: d.id, name: d.name, at: d.at })); return { error: reason(r.body), devices }; }
    if (r.status !== 200 || !r.body.token) return { error: reason(r.body), code: r.body.error };
    try { accept(r.body); } catch (e) { return { error: e.message }; }
    stopWaiting();
    error = null;
    await sync();
    return { ok: true };
  }

  function stopWaiting() {
    if (waiting) clearTimeout(waiting.timer);
    waiting = null;
  }

  // Depois do checkout: tenta ativar até o Pix cair (ou 30 min).
  function waitPayment() {
    stopWaiting();
    waiting = { until: Date.now() + WAIT_PAY, timer: null, renew: !!data.token, paidUntil: data.paidUntil };
    const step = async () => {
      if (!waiting) return;
      if (waiting.renew && data.token) {
        // Renovação: o PC já tem token; basta o servidor mostrar a validade nova.
        await sync(true);
        if (data.paidUntil && data.paidUntil !== waiting.paidUntil) { stopWaiting(); onChange(source, true); return; }
      } else {
        // Primeira compra, ou renovação depois de vencer (o token caiu): ativa pela chave quando o Pix cair.
        const r = await activate(data.key);
        if (r.ok || (r.code && r.code !== 'unpaid')) { stopWaiting(); onChange(source, true); return; }
      }
      if (Date.now() > waiting.until) { stopWaiting(); onChange(source, true); return; }
      waiting.timer = setTimeout(step, poll);
    };
    waiting.timer = setTimeout(step, Math.min(poll, 5000));
  }

  // Assinar (com e-mail) ou renovar (com o token deste PC): abre o Mercado Pago no navegador.
  // O cupom de criador vale só na 1ª compra: quem já tem token (renovação) nunca o envia.
  async function checkout(email, coupon) {
    const renew = !!(data.token || data.key);
    const req = data.token ? { token: data.token } : data.key && !email ? { key: data.key } : { email: String(email || '').trim() };
    const code = String(coupon || '').trim();
    if (code && !data.token) req.coupon = code;
    if (!renew && !/^\S+@\S+\.\S+$/.test(req.email || '')) return { error: 'digite o seu e-mail para o Mercado Pago' };
    let r;
    try { r = await post('/v1/checkout', req); } catch { return { error: 'sem contato com o servidor do Premium' }; }
    if (r.status !== 200 || !r.body.url) return { error: reason(r.body) };
    data.key = r.body.key;
    if (req.email) data.email = req.email;
    save();
    openUrl(r.body.url);
    waitPayment();
    return { ok: true, key: data.key };
  }

  // Pré-visualização do cupom: o servidor responde igual para qualquer falha, então o aviso também é um só.
  async function coupon(code, email) {
    const c = String(code || '').trim();
    if (!c) return { error: 'digite o código do cupom' };
    const req = { code: c };
    if (data.token) req.token = data.token;
    else if (data.key) req.key = data.key;
    else req.email = String(email || '').trim();
    let r;
    try { r = await post('/v1/coupon', req); } catch { return { error: 'sem contato com o servidor do Premium' }; }
    if (r.status === 200 && r.body.valid) return { ok: true, code: r.body.code, price: r.body.price, original: r.body.original, discountPct: r.body.discountPct };
    return { error: 'cupom inválido ou já usado (vale só na 1ª compra)' };
  }

  async function release(key, device) {
    try {
      const r = await post('/v1/release', { key: String(key || data.key || ''), device: String(device || '') });
      if (r.status !== 200) return { error: reason(r.body) };
      devices = devices && devices.filter((d) => d.id !== device);
      return { ok: true, released: r.body.released || 0 };
    } catch {
      return { error: 'sem contato com o servidor do Premium' };
    }
  }

  // Sair: libera a vaga deste PC no servidor (se der) e esquece o token. A chave fica, para reativar.
  async function logout() {
    stopWaiting();
    if (data.token) { try { await post('/v1/release', { token: data.token }); } catch { /* sem rede: a vaga fica até liberar de outro PC */ } }
    data.paidUntil = null;
    drop(null);
    onChange(null, true);
    return { ok: true };
  }

  // Esquecer a chave deste PC (para usar outra).
  function forgetKey() {
    if (data.token) return { error: 'saia do Premium neste PC antes' };
    data.key = null;
    data.email = null;
    save();
    return { ok: true };
  }

  function state() {
    const now = Date.now();
    const owner = !!(claims && claims.o);
    return {
      active: !!source, dev: !!devFile, email: data.email, key: data.key, owner, exp: claims ? claims.exp : null,
      paidUntil: owner ? null : data.paidUntil, renewSoon: !owner && !!data.paidUntil && data.paidUntil - now < RENEW_WARN,
      linked: !!data.token || !!devFile, error, busy, waiting: !!waiting, devices,
    };
  }

  return { sync, checkout, coupon, activate, release, logout, forgetKey, state, source: () => source };
}

module.exports = { create };
