// Backup das contas num arquivo cifrado com a senha do usuário (scrypt + AES-256-GCM). Guarda a
// configuração, o histórico e os logins (jogo, Twitch e Kick). A licença Premium fica de fora: ela é
// presa ao PC. Senha esquecida não tem volta.
const crypto = require('crypto');

const APP = 'pokeidle-deck-backup';
const ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const derive = (password, salt) => crypto.scryptSync(String(password), salt, 32, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });

function seal(data, password) {
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', derive(password, salt), iv);
  const body = Buffer.concat([c.update(JSON.stringify(data), 'utf8'), c.final()]);
  return JSON.stringify({ app: APP, v: 1, salt: salt.toString('base64'), iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), data: body.toString('base64') });
}

// Abre e confere o arquivo inteiro antes de qualquer coisa ser gravada.
function open(text, password) {
  let file = null;
  try { file = JSON.parse(text); } catch { /* não é backup */ }
  if (!file || file.app !== APP || file.v !== 1) throw new Error('esse arquivo não é um backup do deck');
  let data;
  try {
    const b = (k) => Buffer.from(String(file[k]), 'base64');
    const d = crypto.createDecipheriv('aes-256-gcm', derive(password, b('salt')), b('iv'), { authTagLength: 16 });
    d.setAuthTag(b('tag'));
    data = JSON.parse(Buffer.concat([d.update(b('data')), d.final()]).toString('utf8'));
  } catch {
    throw new Error('senha errada ou arquivo alterado');
  }
  const accounts = data && data.config && data.config.accounts;
  if (!Array.isArray(accounts) || accounts.length > 4 || !accounts.every((a) => a && ID.test(a.id) && typeof a.name === 'string') || !data.sessions) {
    throw new Error('o conteúdo do backup não confere');
  }
  return data;
}

const GLOBALS = ['layout', 'ultra', 'reduceMotion', 'echo', 'alerts', 'reconnect', 'idle', 'light', 'webhook'];

// Junta o backup à configuração atual: conta que já existe é atualizada, conta nova entra se houver vaga e
// nenhuma conta atual é apagada.
function merge(current, saved) {
  const out = { restored: [], skipped: [] };
  for (const a of saved.accounts) {
    const account = { id: a.id, name: a.name.slice(0, 40), enabled: a.enabled !== false, muted: !!a.muted, zoom: Number(a.zoom) || 1 };
    const i = current.accounts.findIndex((x) => x.id === a.id);
    if (i >= 0) current.accounts[i] = { ...account, enabled: current.accounts[i].enabled };
    else if (current.accounts.length < 4) current.accounts.push(account);
    else { out.skipped.push(account.name); continue; }
    current.removed = current.removed.filter((x) => x.id !== a.id);
    for (const [from, to] of [[saved.restock, current.restock], [saved.lives && saved.lives.accounts, current.lives.accounts],
      [saved.lives && saved.lives.pinned, current.lives.pinned], [saved.lives && saved.lives.autoRedeem, current.lives.autoRedeem]]) {
      if (from && from[a.id]) to[a.id] = from[a.id];
    }
    out.restored.push(account);
  }
  for (const k of GLOBALS) if (saved[k] !== undefined) current[k] = saved[k];
  if (saved.lives) for (const k of ['on', 'perSite', 'autoClaim', 'extras']) if (saved.lives[k] !== undefined) current.lives[k] = saved.lives[k];
  return out;
}

module.exports = { seal, open, merge };
