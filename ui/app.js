// Interface do deck: barra, grade das contas (o jogo de cada conta é uma view nativa posta por cima do
// corpo da célula) e os painéis de recompra, lives e central.
'use strict';

let S = null;
const $ = (s) => document.querySelector(s);
const fmt = (v) => (v == null ? '—' : Math.round(v).toLocaleString('pt-BR'));
// 1234567 → "1,2 mi"
const short = (v) => {
  if (v == null) return '—';
  const a = Math.abs(v);
  const f1 = (x) => x.toLocaleString('pt-BR', { maximumFractionDigits: x < 10 ? 1 : 0 });
  if (a >= 1e9) return `${f1(v / 1e9)} bi`;
  if (a >= 1e6) return `${f1(v / 1e6)} mi`;
  if (a >= 1e4) return `${f1(v / 1e3)} mil`;
  return Math.round(v).toLocaleString('pt-BR');
};
const dur = (ms) => { const m = Math.floor(ms / 60000); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`; };

function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'value') el.value = v;
    else if (k === 'checked') el.checked = !!v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : String(kid));
  return el;
}
const act = (name, ...args) => window.deck.act(name, ...args);

// ───────────────────────── barra ─────────────────────────
$('#add').onclick = async () => {
  const r = await act('add');
  if (typeof r !== 'string') return;
  if (r.startsWith('máximo')) alert(r); else openFirstAccess(r);
};
for (const b of document.querySelectorAll('#layouts button')) b.onclick = () => act('layout', b.dataset.layout);
$('#echo').onclick = () => act('setEcho', !S.echo);
$('#ultra').onclick = () => act('setUltra', !S.ultra);
$('#motion').onclick = () => act('setMotion', !S.reduceMotion);
$('#openRestock').onclick = () => openRestock();
$('#openLives').onclick = () => openLives();
$('#openCentral').onclick = () => openCentral();
$('#openRemoved').onclick = () => openRemoved();
$('#openGains').onclick = () => openGains();
$('#openAlerts').onclick = () => openAlerts();
$('#reloadAll').onclick = () => act('reloadAll');
$('#muteAll').onclick = () => act('muteAll');
$('#update').onclick = () => act('openUpdate');

function renderBar() {
  for (const b of document.querySelectorAll('#layouts button')) b.classList.toggle('on', S.layout === b.dataset.layout);
  $('#echo').classList.toggle('on', S.echo);
  $('#ultra').classList.toggle('on', S.ultra);
  $('#motion').classList.toggle('on', S.reduceMotion);
  $('#openLives').classList.toggle('on', S.livesOn);
  $('#openLives').classList.add('toggle');
  $('#add').disabled = S.accounts.length >= 4;
  const on = S.accounts.filter((a) => a.enabled);
  const u = S.update && S.update.version ? S.update : null;
  $('#update').hidden = !u;
  if (u) {
    $('#update').textContent = u.ready ? `⟳ Reiniciar para atualizar (${u.version})`
      : u.downloading ? `⬇ Baixando ${u.version}… ${u.percent}%` : `⬆ Atualizar (${u.version})`;
    $('#update').title = u.ready ? 'Fecha o deck, instala a versão nova e abre de novo'
      : u.downloading ? 'Baixando. Se travar, o clique abre a página da versão no GitHub' : 'Abre a página da versão nova no GitHub';
  }
  $('#muteAll').textContent = on.length && on.every((a) => a.muted) ? '🔊 Todas' : '🔇 Todas';
  const off = $('#off');
  off.replaceChildren(...S.accounts.filter((a) => !a.enabled).map((a) =>
    h('button', { class: 'ghost', title: 'Ligar esta conta', onclick: () => act('toggleEnabled', a.id) }, `⏻ ${a.name}`)));
}

// ───────────────────────── grade ─────────────────────────
const cells = new Map();

function visibleAccounts() {
  const on = S.accounts.filter((a) => a.enabled);
  if (S.focus && on.some((a) => a.id === S.focus)) return on.filter((a) => a.id === S.focus);
  if (S.layout === 'tabs') {
    const cur = on.find((a) => a.id === tabActive) || on[0];
    return cur ? [cur] : [];
  }
  return on;
}
let tabActive = null;

function gridTemplate(n) {
  const g = $('#grid');
  const wide = g.clientWidth > 1700;
  let cols = 1; let rows = 1; let span3 = false;
  if (S.layout === 'cols') cols = n;
  else if (S.layout === 'rows') rows = n;
  else if (n === 2) cols = 2;
  else if (n === 3) { if (wide) cols = 3; else { cols = 2; rows = 2; span3 = true; } }
  else if (n >= 4) { cols = 2; rows = 2; }
  g.style.gridTemplateColumns = `repeat(${Math.max(1, cols)}, minmax(0, 1fr))`;
  g.style.gridTemplateRows = `repeat(${Math.max(1, rows)}, minmax(0, 1fr))`;
  return span3;
}

function renderTabs() {
  const on = S.accounts.filter((a) => a.enabled);
  const show = S.layout === 'tabs' || (S.focus && on.length > 1);
  const t = $('#tabs');
  t.hidden = !show;
  if (!show) return;
  const cur = S.focus || (on.find((a) => a.id === tabActive) || on[0] || {}).id;
  t.replaceChildren(...[...on.map((a, i) => h('button', { class: a.id === cur ? 'on' : '', title: `Ctrl+${i + 1}`,
    onclick: () => { if (S.focus) act('focus', a.id); else { tabActive = a.id; render(); } } }, a.name)),
  S.focus ? h('button', { class: 'ghost', onclick: () => act('focus', S.focus) }, '⤡ ver todas') : null].filter(Boolean)); // um null aqui vira o texto "null" na tela
}

function badgeRestock(a) {
  if (!a.connected) return h('span', { class: 'badge', onclick: () => openRestock(a.id) }, a.login ? 'na tela de login' : 'conectando…');
  if (!a.restock.on) return h('span', { class: 'badge', onclick: () => openRestock(a.id), title: 'Recompra desligada' }, 'recompra off');
  if (!(S.premium && S.premium.active)) return h('span', { class: 'badge warn', onclick: () => openRestock(a.id), title: 'A recompra automática é do MultiIdleVerse Premium' }, 'recompra: ⭐ Premium');
  const last = a.restock.last ? a.restock.last.replace(/^\S+\s/, '') : 'vigiando o estoque';
  return h('span', { class: `badge ${a.restock.paused ? 'warn' : 'ok'}`, title: a.restock.last || '', onclick: () => openRestock(a.id) }, `recompra: ${last}`);
}
const hhmm = (t) => new Date(t).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
function badgeBonus(a) {
  if (!a.bonus) return null;
  return h('span', { class: 'badge ok', title: ['Bônus das lives ativos:', ...a.bonus.flatMap((b) => b.detail)].join('\n') },
    `⚡ ${a.bonus.map((b) => `${b.label} ${b.left}`).join(' · ')}`);
}
function badgeLives(a) {
  if (!a.lives) return null;
  if (a.lives.paused) return h('span', { class: 'badge warn', onclick: () => openLives() }, `▶ pausadas até ${hhmm(a.lives.paused)}`);
  const parts = [];
  const flags = [];
  const why = [];
  const missing = [];
  for (const site of ['twitch', 'kick']) {
    const s = a.lives[site];
    const tag = site === 'twitch' ? 'TW' : 'KK';
    const name = site === 'twitch' ? 'Twitch' : 'Kick';
    if (s.wanted && !s.login) missing.push(name);
    if (s.stopped) { flags.push(`${tag} resgate parado`); why.push(`Resgate da ${name}: ${s.stopped}`); }
    if (s.slots.length) parts.push(`${tag} ${s.slots.map((x) => `${x.channel}${x.playing === false ? '⏸' : ''}`).join(', ')}`);
  }
  const wanted = ['twitch', 'kick'].filter((site) => a.lives[site].wanted);
  const idle = wanted.length && wanted.every((site) => !a.lives[site].login);
  const text = idle ? 'não farma: sem login' : [...flags, ...parts].join(' · ') || 'sem lives no ar';
  const notes = [...why, ...missing.map((name) => `Sem login na ${name} nesta conta`)];
  return h('span', { class: `badge ${why.length || idle ? 'warn' : parts.length ? 'ok' : ''}`, title: notes.join('\n') || text, onclick: () => openLives() }, `▶ ${text}`);
}

function badgeStats(a) {
  const s = a.stats;
  if (!s) return [];
  const out = [];
  if (s.goldH != null) out.push(h('span', { class: 'stat', title: `Nesta sessão: ${short(s.netH)} ouro/h líquido (${short(s.goldH)} bruto, menos pokébolas, poções e revives usados) · ${short(s.xpH)} XP/h · ${s.caps} capturas` }, '📈 ', short(s.netH), '/h'));
  if (s.idle) out.push(h('span', { class: 'badge bad keep', title: 'Sem abates há um tempo: confira o time, o Centro e as pokébolas' }, '⏸ parada'));
  if (s.low) out.push(h('span', { class: 'badge warn keep', title: 'Estoque abaixo do mínimo da recompra (desligada)', onclick: () => openRestock(a.id) }, '📦 baixo'));
  if (s.shinySeen || s.shinies) out.push(h('span', { class: 'badge ok keep', title: `Shinies nesta sessão: ${s.shinySeen} vistos, ${s.shinies} capturados`, onclick: () => openGains() }, `✨ ${s.shinies}/${s.shinySeen}`));
  if (s.prey && s.prey.done < s.prey.total) out.push(h('span', { class: 'badge warn keep', title: 'Cartelas do Prey sem rolar hoje (vira às 18 h de Brasília). Clique para abrir o Prey', onclick: () => act('openPrey', a.id) }, `Prey ${s.prey.done}/${s.prey.total}`));
  if (s.reconnecting && !a.connected) out.push(h('span', { class: 'badge warn keep', title: 'Sem conexão: o deck está recarregando esta conta' }, 'reconectando'));
  return out;
}

function renderGrid() {
  const g = $('#grid');
  const vis = visibleAccounts();
  $('#empty').hidden = S.accounts.length > 0;
  const span3 = gridTemplate(vis.length);
  const keep = new Set();
  vis.forEach((a, i) => {
    keep.add(a.id);
    let c = cells.get(a.id);
    if (!c) {
      c = { el: h('div', { class: 'cell' }), head: h('div', { class: 'head' }), body: h('div', { class: 'body' }, h('div', { class: 'hint' }, 'carregando…')) };
      c.el.append(c.head, c.body);
      cells.set(a.id, c);
    }
    c.el.style.gridColumn = span3 && i === 2 ? '1 / span 2' : '';
    const idx = S.accounts.findIndex((x) => x.id === a.id);
    if (c.editing) return; // não redesenha o cabeçalho enquanto renomeia
    const key = JSON.stringify([{ ...a, playing: Math.floor(a.playing / 60000) }, idx, S.accounts.length, S.focus]);
    if (c.key === key && g.children[i] === c.el) return;
    c.key = key;
    const name = h('span', { class: 'name', title: 'Duplo clique para renomear', ondblclick: () => {
      c.editing = true;
      const input = h('input', { type: 'text', value: a.name, maxlength: 40, style: 'width:140px' });
      const done = (ok) => { if (!c.editing) return; c.editing = false; c.key = null; if (ok && input.value.trim()) act('rename', a.id, input.value.trim()); else render(); };
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') done(true); if (e.key === 'Escape') done(false); });
      input.addEventListener('blur', () => done(true));
      name.replaceWith(input);
      input.focus();
      input.select();
    } }, a.name);
    c.head.replaceChildren(...[
      name,
      a.nick ? h('span', { class: 'nick' }, a.nick) : null,
      h('span', { class: 'stat gold', title: 'Ouro' }, '● ', fmt(a.gold)),
      h('span', { class: 'stat', title: 'Tempo jogando nesta sessão' }, '⏱ ', dur(a.playing)),
      ...badgeStats(a),
      badgeRestock(a),
      badgeBonus(a),
      badgeLives(a),
      h('span', { class: 'tools' },
        h('button', { class: 'ghost opt', title: 'Mover para a esquerda', disabled: idx === 0, onclick: () => act('move', a.id, -1) }, '◀'),
        h('button', { class: 'ghost opt', title: 'Mover para a direita', disabled: idx === S.accounts.length - 1, onclick: () => act('move', a.id, 1) }, '▶'),
        h('button', { class: 'ghost opt', title: 'Diminuir zoom', onclick: () => act('zoom', a.id, -0.1) }, '−'),
        h('button', { class: 'ghost opt', title: 'Zoom 100% (atual: ' + Math.round((a.zoom || 1) * 100) + '%)', onclick: () => act('zoom', a.id, 0) }, `${Math.round((a.zoom || 1) * 100)}%`),
        h('button', { class: 'ghost opt', title: 'Aumentar zoom', onclick: () => act('zoom', a.id, 0.1) }, '+'),
        h('button', { class: 'ghost', title: a.muted ? 'Ligar o som' : 'Silenciar', onclick: () => act('toggleMute', a.id) }, a.muted ? '🔇' : '🔊'),
        h('button', { class: 'ghost', title: S.focus === a.id ? 'Ver todas' : 'Ampliar', onclick: () => act('focus', a.id) }, S.focus === a.id ? '⤡' : '⤢'),
        h('button', { class: 'ghost', title: 'Recarregar (F5 com o jogo da conta em foco)', onclick: () => act('reload', a.id) }, '⟳'),
        h('button', { class: 'ghost', title: 'Importar sessão (login pelo Google no navegador normal)', onclick: () => openImport(a.id) }, '🔑'),
        h('button', { class: 'ghost', title: 'Desligar (fecha o jogo desta conta)', onclick: () => act('toggleEnabled', a.id) }, '⏻'),
        h('button', { class: 'ghost', title: 'Remover (dá para restaurar no ⋯)', onclick: () => { if (confirm(`Remover "${a.name}"? Dá para restaurar depois no menu ⋯.`)) act('remove', a.id); } }, '✕'),
      ),
    ].filter(Boolean));
    if (g.children[i] !== c.el) g.insertBefore(c.el, g.children[i] || null);
  });
  for (const [id, c] of cells) if (!keep.has(id)) { c.el.remove(); if (!S.accounts.some((a) => a.id === id)) cells.delete(id); }
  sendRects();
}

function sendRects() {
  const rects = {};
  for (const [id, c] of cells) {
    if (!c.el.isConnected) continue;
    const r = c.body.getBoundingClientRect();
    rects[id] = { x: r.left, y: r.top, w: r.width, h: r.height };
  }
  window.deck.rects(rects);
}
new ResizeObserver(sendRects).observe($('#grid'));

function render() {
  if (!S) return;
  renderBar();
  renderTabs();
  renderGrid();
  if (panel.refresh) panel.refresh();
}

window.deck.onState((s) => { S = s; render(); });
window.deck.state().then((s) => { S = s; render(); });

// ───────────────────────── painéis ─────────────────────────
const panel = { refresh: null, timer: null };
function openPanel(title, build) {
  clearInterval(panel.timer);
  panel.timer = null;
  act('panel', true);
  $('#panelTitle').textContent = title;
  $('#overlay').hidden = false;
  panel.refresh = null;
  build($('#panelBody'));
}
function closePanel() {
  clearInterval(panel.timer);
  panel.timer = null;
  panel.refresh = null;
  $('#overlay').hidden = true;
  $('#panelBody').replaceChildren();
  act('panel', false);
}
$('#panelClose').onclick = closePanel;
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#overlay').hidden) closePanel(); });

function redrawPanel(body, ...kids) {
  const top = body.scrollTop;
  const log = body.querySelector('.log');
  const inLog = log ? log.scrollTop : 0;
  body.replaceChildren(...kids);
  body.scrollTop = top;
  const after = body.querySelector('.log');
  if (after) after.scrollTop = inLog;
}
function accountPicker(selected, onPick) {
  return h('select', { onchange: (e) => onPick(e.target.value) },
    S.accounts.map((a) => h('option', { value: a.id, selected: a.id === selected ? 'selected' : null }, a.name)));
}
const num = (v, onchange, title) => h('input', { type: 'number', min: 0, step: 1, value: v, title, onchange: (e) => onchange(Number(e.target.value)) });
const chk = (label, v, onchange) => h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: v, onchange: (e) => onchange(e.target.checked) }), label);

// ───────── Premium ─────────
// Assinatura e ativação ficam no topo do painel da recompra (o único recurso premium do deck por enquanto).
const premiumForm = { email: '', key: '', coupon: '', cp: null, msg: null, busy: false };
const brl = (n) => 'R$ ' + Number(n).toFixed(2).replace('.', ',');
const dateBR = (t) => new Date(t).toLocaleDateString('pt-BR');
function premiumBox(redraw) {
  const p = S.premium || {};
  const f = premiumForm;
  const run = async (name, ...args) => {
    f.busy = true; f.msg = null; redraw();
    const r = await act(name, ...args);
    f.busy = false;
    if (!(r && r.ok)) f.msg = (r && r.error) || 'não deu certo';
    redraw();
    return r;
  };
  const inp = (key, attrs) => h('input', { ...attrs, value: f[key], oninput: (e) => { f[key] = e.target.value; } });
  const devicesList = (p.devices || []).length ? h('div', {}, p.devices.map((d) => h('div', { class: 'row' }, `${d.name} · usado em ${dateBR(d.at)}`,
    h('button', { onclick: async () => { const r = await run('premiumRelease', p.key, d.id); if (r && r.ok) await run('premiumActivate', p.key); } }, 'Liberar e usar aqui')))) : null;
  const msg = f.msg || p.error;
  // Cupom de criador: vale só na 1ª compra, então o campo aparece só para quem ainda não pagou.
  const payLabel = f.cp ? `Pagar com Pix (${brl(f.cp.price)})` : 'Pagar com Pix (R$ 9,90)';
  const couponRow = h('div', { class: 'row' }, 'Cupom de criador (opcional):',
    h('input', { type: 'text', placeholder: 'CÓDIGO', size: 14, value: f.coupon, oninput: (e) => { f.coupon = e.target.value; f.cp = null; } }),
    h('button', { disabled: f.busy, onclick: async () => {
      f.busy = true; f.msg = null; redraw();
      const r = await act('premiumCoupon', f.coupon, f.email);
      f.busy = false;
      f.cp = r && r.ok ? r : null;
      if (!f.cp) f.msg = (r && r.error) || 'não deu certo';
      redraw();
    } }, 'Aplicar'),
    f.cp ? h('span', { class: 'muted' }, `cupom ${f.cp.code}: ${brl(f.cp.price)} no 1º pagamento (-${f.cp.discountPct}%)`) : null);
  if (p.active) {
    const left = p.paidUntil ? Math.ceil((p.paidUntil - Date.now()) / 864e5) : null;
    return h('div', { class: 'box premium on' },
      h('div', { class: 'row' }, h('b', {}, '⭐ MultiIdleVerse Premium ativo'),
        h('span', { class: 'muted' }, p.dev ? 'módulo local (desenvolvimento)' : p.owner ? 'licença de dono' : p.paidUntil ? `pago até ${dateBR(p.paidUntil)}${left <= 0 ? ' (vencido: renove)' : ''}` : ''),
        p.renewSoon ? h('button', { class: 'primary', disabled: f.busy || p.waiting, onclick: () => run('premiumCheckout') }, p.waiting ? 'esperando o Pix…' : 'Renovar com Pix (R$ 9,90)') : null,
        p.dev ? null : h('button', { class: 'ghost', onclick: async () => { if (confirm('Sair do Premium neste PC? A vaga deste PC é liberada; a chave continua valendo.')) await run('premiumLogout'); } }, 'Sair deste PC')),
      p.key && !p.owner ? h('div', { class: 'muted' }, 'Chave da licença (use no 2º PC): ', h('code', { class: 'sel' }, p.key)) : null,
      p.waiting ? h('div', { class: 'muted' }, 'Pague o Pix na página do Mercado Pago. A validade nova aparece aqui sozinha.') : null,
      msg ? h('div', { class: 'warn' }, msg) : null);
  }
  return h('div', { class: 'box premium' },
    h('h3', {}, '⭐ Recompra automática é Premium'),
    h('div', { class: 'muted' }, 'MultiIdleVerse Premium: R$ 9,90 por 30 dias, pago por Pix no Mercado Pago. Sem renovação automática: perto de vencer, o deck avisa e você paga outro Pix se quiser. Libera a recompra aqui e os recursos premium dos próximos apps. O resto do deck continua grátis.'),
    p.waiting
      ? h('div', { class: 'row' }, h('b', {}, 'Esperando o Pix…'), h('span', { class: 'muted' }, 'pague na página do Mercado Pago que abriu no navegador; o Premium liga sozinho aqui.'))
      : p.key
        ? h('div', { class: 'row' }, 'Sua chave:', h('code', { class: 'sel' }, p.key),
          h('button', { class: 'primary', disabled: f.busy, onclick: () => run('premiumCheckout', '', f.coupon) }, payLabel),
          h('button', { disabled: f.busy, onclick: () => run('premiumActivate', p.key) }, 'Já paguei: ativar'),
          h('button', { class: 'ghost', onclick: () => { act('premiumForgetKey').then(redraw); } }, 'Usar outra chave'))
        : h('div', { class: 'row' }, 'Assinar:',
          inp('email', { type: 'email', placeholder: 'seu e-mail', size: 26, onkeydown: (e) => { if (e.key === 'Enter') run('premiumCheckout', f.email, f.coupon); } }),
          h('button', { class: 'primary', disabled: f.busy, onclick: () => run('premiumCheckout', f.email, f.coupon) }, f.busy ? 'abrindo…' : payLabel)),
    p.waiting ? null : couponRow,
    p.key || p.waiting ? null : h('div', { class: 'row' }, 'Já tem uma chave?',
      inp('key', { type: 'text', placeholder: 'MIV-XXXX-XXXX-XXXX-XXXX', size: 28, onkeydown: (e) => { if (e.key === 'Enter') run('premiumActivate', f.key); } }),
      h('button', { disabled: f.busy, onclick: () => run('premiumActivate', f.key) }, 'Ativar neste PC')),
    h('div', { class: 'muted' }, 'A chave vale em 2 PCs. Guarde-a: é com ela que você ativa de novo. ', h('a', { href: '#', onclick: (e) => { e.preventDefault(); act('premiumPage'); } }, 'Dúvidas e termos')),
    msg ? h('div', { class: 'warn' }, msg) : null,
    devicesList);
}

// ───────── recompra ─────────
function openRestock(id) {
  if (!S.accounts.length) return;
  let cur = id || S.accounts[0].id;
  let cfg = null;
  let sum = null;
  openPanel('Recompra', (body) => {
    async function load() {
      const r = await act('restockGet', cur);
      cfg = r.config;
      sum = r.summary;
      draw();
    }
    const save = () => act('restockSet', cur, cfg);
    function ruleBox(title, key, options, note) {
      const r = cfg[key];
      return h('div', { class: 'box' },
        h('h3', {}, title),
        h('div', { class: 'row' }, chk('repor automaticamente', r.on, (v) => { r.on = v; save(); })),
        options ? h('div', { class: 'row' }, 'Qual:', h('select', { onchange: (e) => { r.id = Number(e.target.value); save(); } }, options.map((o) =>
          h('option', { value: o.id, selected: o.id === r.id ? 'selected' : null }, o.label)))) : null,
        h('div', { class: 'row' }, 'Recomprar abaixo de', num(r.below, (v) => { r.below = v; save(); }), 'até ter', num(r.keep, (v) => { r.keep = v; save(); })),
        note ? h('div', { class: 'muted' }, note) : null);
    }
    function draw() {
      const s = sum || {};
      const potions = s.potions || [];
      const potionOpts = [{ id: 0, label: 'Melhor custo-benefício (automático)' }, ...potions.map((p) => ({ id: p.id,
        label: `${p.name} · ${fmt(p.price)} ouro · cura ${fmt(p.heal)}${p.golden ? ' (% do HP)' : ''}${p.cost != null ? ` · ${p.cost.toFixed(2)} ouro/HP` : ''} · tem ${fmt(p.have)}` }))];
      const ballOpts = [{ id: 0, label: '— escolha —' }, ...(s.balls || []).map((b) => ({ id: b.id, label: `${b.name} · ${fmt(b.price)} ouro · tem ${fmt(b.have)}` }))];
      const chosen = potions.find((p) => p.id === s.potionId);
      const premiumOn = !!(S.premium && S.premium.active);
      body.replaceChildren(
        premiumBox(draw),
        h('div', { class: 'row' }, 'Conta:', accountPicker(cur, (v) => { cur = v; load(); }),
          h('span', { class: 'muted' }, s.connected ? `conectada · ${s.nick || ''} · ouro ${fmt(s.gold)}${s.maxHp ? ` · HP do ativo ${fmt(s.maxHp)}` : ''}` : 'jogo não conectado (entre na conta)')),
        h('div', { class: 'box' },
          h('div', { class: 'row' }, chk(h('b', {}, 'Recompra ligada nesta conta'), cfg.on, (v) => { cfg.on = v; save(); })),
          h('div', { class: 'row' }, 'Nunca gastar abaixo de', num(cfg.goldFloor, (v) => { cfg.goldFloor = v; save(); }), 'de ouro'),
          h('div', { class: 'row' }, 'Todas as contas:',
            h('button', { onclick: async () => { await act('restockAll', true); load(); } }, 'Ligar em todas'),
            h('button', { onclick: async () => { await act('restockAll', false); load(); } }, 'Desligar em todas')),
          h('div', { class: 'muted' }, 'Compra no Market do NPC, uma compra a cada 4 s, pelo mesmo pedido do botão Comprar do jogo. Ordem: poções, revives, pokébolas.'),
          premiumOn ? null : h('div', { class: 'muted warn' }, 'Sem o Premium, as regras ficam salvas mas nada é comprado. O aviso de estoque baixo continua grátis.')),
        h('div', { class: 'cols' },
          h('div', {}, ruleBox('Poções', 'potions', potionOpts, chosen ? `Comprando agora: ${chosen.name}` : 'A soma conta todas as poções (menos a Golden).'),
            h('div', { class: 'row' }, chk('Pôr a poção escolhida em 1º na fila do "Usar Poções"', cfg.potionFirst, (v) => { cfg.potionFirst = v; save(); }))),
          ruleBox('Revives', 'revives', null, 'Compra o revive mais barato do NPC.'),
          ruleBox('Pokébolas', 'balls', ballOpts)),
        h('div', { class: 'box' }, h('h3', {}, 'Registro'), h('div', { class: 'log' }, (s.log || []).slice().reverse().join('\n') || 'nada ainda')),
      );
    }
    load();
    panel.timer = setInterval(async () => {
      if (document.activeElement && document.activeElement.closest('#panelBody') && document.activeElement.tagName !== 'BUTTON') return;
      const r = await act('restockGet', cur);
      sum = r.summary;
      draw();
    }, 3000);
  });
}

// ───────── lives ─────────
function openLives() {
  openPanel('Lives da Twitch e da Kick', async (body) => {
    let c = await act('lives', 'getConfig');
    const save = async () => {
      await act('lives', 'setConfig', { ...c, extras: { twitch: c.extras.twitch.join(' '), kick: c.extras.kick.join(' ') } });
      c = await act('lives', 'getConfig');
      draw();
    };
    function siteChannels(site) {
      const list = c.official[site].filter((s) => s.active).map((s) => s.channel);
      for (const x of c.extras[site]) if (!list.includes(x)) list.push(x);
      return list;
    }
    function accountBox(a) {
      const sites = ['twitch', 'kick'];
      return h('div', { class: 'box' },
        h('h3', {}, a.name),
        ...sites.map((site) => h('div', { class: 'row' },
          chk(site === 'twitch' ? 'Twitch' : 'Kick', a.sites[site], (v) => { a.sites[site] = v; save(); }),
          a.login[site] ? h('span', { class: 'pill' }, 'logado') : h('span', { class: 'pill live' }, 'sem login'),
          h('span', { class: `pill ${a.linked[site] === false ? 'live' : ''}`, title: 'Vínculo da conta do site dentro do jogo' }, a.linked[site] == null ? 'vínculo: ?' : a.linked[site] ? 'vinculada no jogo' : 'não vinculada no jogo'),
          h('button', { onclick: () => act('lives', 'login', a.id, site) }, a.login[site] ? 'Trocar login' : `Entrar na ${site === 'twitch' ? 'Twitch' : 'Kick'}`),
          h('button', { title: 'Usar o login do seu navegador normal', onclick: () => openLivesImport(a, site) }, '🔑 Importar'),
          ...Array.from({ length: c.perSite[site] }, (_, i) => h('select', { title: `Vaga ${i + 1}: fixar canal`, onchange: (e) => { a.pinned[site][i] = e.target.value || null; save(); } },
            h('option', { value: '' }, `vaga ${i + 1}: automática`),
            siteChannels(site).map((ch) => h('option', { value: ch, selected: a.pinned[site][i] === ch ? 'selected' : null }, ch)))))),
        ...['twitch', 'kick'].filter((site) => a.stopped[site]).map((site) => h('div', { class: 'row', style: 'color:var(--warn)' }, `${site === 'twitch' ? 'Twitch' : 'Kick'}: resgate parado — ${a.stopped[site]}`)),
        h('div', { class: 'row' },
          chk('Resgatar sozinho', a.redeem.on, (v) => { a.redeem.on = v; save(); }),
          h('select', { onchange: (e) => { a.redeem.reward = e.target.value; save(); } }, c.rewards.map((r) => h('option', { value: r.key, selected: a.redeem.reward === r.key ? 'selected' : null }, r.label))),
          h('select', { onchange: (e) => { a.redeem.pack = e.target.value; save(); } },
            h('option', { value: 'max', selected: a.redeem.pack === 'max' ? 'selected' : null }, 'maior pacote que o saldo paga'),
            h('option', { value: 'min', selected: a.redeem.pack === 'min' ? 'selected' : null }, 'menor pacote')),
          h('select', { title: 'As horas de bônus se somam: gastar logo não desperdiça', onchange: (e) => { a.redeem.when = e.target.value; save(); } },
            h('option', { value: 'always', selected: a.redeem.when !== 'ending' ? 'selected' : null }, 'assim que o saldo der'),
            h('option', { value: 'ending', selected: a.redeem.when === 'ending' ? 'selected' : null }, 'só quando o bônus estiver acabando'))));
    }
    function officialRow(site) {
      const list = c.official[site];
      if (!list.length) return h('span', { class: 'muted' }, 'ainda sem a lista do jogo (abra uma conta logada)');
      return list.filter((s) => s.active).map((s) => h('span', { class: `pill ${s.live ? 'live' : ''}`, style: 'margin-right:4px' }, `${s.live ? '● ' : ''}${s.name || s.channel}`));
    }
    function draw() {
      redrawPanel(body,
        h('div', { class: 'box' },
          h('div', { class: 'row' }, chk(h('b', {}, 'Lives ligadas'), c.on, (v) => { c.on = v; save(); }),
            !c.on ? null : h('button', { title: 'Fecha os players por um tempo e volta sozinho', onclick: async () => { await act('lives', 'pause', c.pausedUntil ? 0 : 60); c = await act('lives', 'getConfig'); draw(); } },
              c.pausedUntil ? `Retomar agora (pausadas até ${hhmm(c.pausedUntil)})` : '⏸ Pausar por 1 h')),
          h('div', { class: 'row' }, 'Vagas por conta: Twitch', h('select', { onchange: (e) => { c.perSite.twitch = Number(e.target.value); save(); } }, [0, 1, 2, 3, 4].map((n) => h('option', { value: n, selected: c.perSite.twitch === n ? 'selected' : null }, n))),
            'Kick', h('select', { onchange: (e) => { c.perSite.kick = Number(e.target.value); save(); } }, [0, 1, 2, 3, 4].map((n) => h('option', { value: n, selected: c.perSite.kick === n ? 'selected' : null }, n))),
            chk('Pegar o baú da Twitch sozinho', c.autoClaim, (v) => { c.autoClaim = v; save(); })),
          h('div', { class: 'muted' }, 'Os players tocam escondidos e mudos, na sessão de cada conta. Os canais vêm da lista oficial do jogo (os no ar com o bônus ligado); se um sai do ar, outro cobre a vaga.')),
        h('div', { class: 'box' }, h('h3', {}, 'Streamers oficiais'),
          h('div', { class: 'row' }, h('b', {}, 'Twitch: '), officialRow('twitch')),
          h('div', { class: 'row' }, h('b', {}, 'Kick: '), officialRow('kick')),
          h('div', { class: 'row' }, 'Canais extras (fora da lista do jogo):'),
          h('div', { class: 'cols' },
            h('textarea', { placeholder: 'Twitch: canais separados por espaço', onchange: (e) => { c.extras.twitch = e.target.value.split(/\s+/).filter(Boolean); save(); } }, c.extras.twitch.join(' ')),
            h('textarea', { placeholder: 'Kick: canais separados por espaço', onchange: (e) => { c.extras.kick = e.target.value.split(/\s+/).filter(Boolean); save(); } }, c.extras.kick.join(' ')))),
        h('div', { class: 'cols' }, c.accounts.map(accountBox)),
        h('div', { class: 'box' }, h('h3', {}, 'Registro'), h('div', { class: 'log' }, c.log.slice().reverse().join('\n') || 'nada ainda')),
      );
    }
    draw();
    panel.timer = setInterval(async () => {
      if (document.activeElement && document.activeElement.closest('#panelBody') && document.activeElement.tagName !== 'BUTTON') return;
      c = await act('lives', 'getConfig');
      draw();
    }, 5000);
  });
}

// ───────── central ─────────
function openCentral() {
  if (!S.accounts.length) return;
  let cur = S.accounts[0].id;
  openPanel('Central das lives', (body) => {
    let data = null;
    let busy = false;
    async function load(refresh) {
      busy = refresh;
      draw();
      data = await act('lives', 'central', cur, refresh);
      busy = false;
      draw();
    }
    function packs(site, ch, kind) {
      const list = (ch.rewards && ch.rewards[kind]) || [];
      if (!ch.rewards) return h('span', { class: 'muted' }, '—');
      if (!list.length) return h('span', { class: 'muted' }, 'não tem');
      return list.map((r) => {
        const afford = ch.points != null && ch.points >= r.cost && !r.blocked;
        return h('button', { class: `pack ${afford ? 'afford' : ''}`, disabled: !afford, title: r.blocked || r.title,
          onclick: async () => {
            if (!confirm(`Resgatar "${r.title}" em ${ch.channel} por ${fmt(r.cost)} pontos?`)) return;
            const out = await act('lives', 'redeem', cur, site, ch.channel, kind, r.id);
            alert(out && out.redeemed ? 'Resgatado.' : `Não deu: ${(out && out.error) || 'sem resposta'}`);
            load(false);
          } }, `${r.title.replace(/pok[eé]idle/ig, '').replace(/[-–|:]+/g, ' ').trim().slice(0, 22)} · ${fmt(r.cost)}`);
      });
    }
    function draw() {
      const kids = [h('div', { class: 'row' }, 'Conta:', accountPicker(cur, (v) => { cur = v; load(false); }),
        h('button', { class: 'primary', disabled: busy, onclick: () => load(true) }, busy ? 'Lendo os canais…' : 'Atualizar saldos'),
        h('span', { class: 'muted' }, 'Lê o saldo e os pacotes de cada canal oficial, pela sessão desta conta.'))];
      if (data) {
        for (const site of ['twitch', 'kick']) {
          const s = data.sites[site];
          kids.push(h('div', { class: 'box' }, h('h3', {}, site === 'twitch' ? 'Twitch' : 'Kick', s.login ? '' : ' — sem login nesta conta'),
            s.channels.length ? h('table', {},
              h('tr', {}, h('th', {}, 'Canal'), h('th', {}, 'Pontos'), ...data.rewards.map((r) => h('th', {}, r))),
              s.channels.map((ch) => h('tr', {},
                h('td', {}, ch.live ? h('span', { class: 'pill live' }, '● ao vivo') : null, ' ', ch.name || ch.channel, ch.error ? h('div', { class: 'muted' }, ch.error) : null),
                h('td', { class: 'num' }, fmt(ch.points)),
                ...data.rewards.map((_, kind) => h('td', {}, packs(site, ch, kind)))))) : h('div', { class: 'muted' }, 'sem canais (a lista vem do jogo)')));
        }
      }
      body.replaceChildren(...kids);
    }
    load(false);
  });
}

// ───────── primeiro acesso ─────────
function openFirstAccess(id) {
  openPanel('Como você entra no PokeIdle?', (body) => {
    body.replaceChildren(
      h('div', { class: 'box' }, h('h3', {}, 'Usuário e senha, ou Discord'),
        h('div', { class: 'row muted' }, 'Entre direto na tela do jogo. Se ainda não tem conta, crie por lá.'),
        h('div', { class: 'row' }, h('button', { class: 'primary', id: 'accessDirect', onclick: closePanel }, 'Ir para o jogo'))),
      h('div', { class: 'box' }, h('h3', {}, 'Google'),
        h('div', { class: 'row muted' }, 'O Google não deixa entrar de dentro de um app. Você entra no seu navegador e traz o login para cá, em 4 passos.'),
        h('div', { class: 'row' }, h('button', { id: 'accessGoogle', onclick: () => openImport(id) }, 'Ver o passo a passo'))));
  });
}

// ───────── importar sessão ─────────
const SNIPPET = "copy(JSON.stringify({ sessao: localStorage.getItem('sessao'), dispositivo: localStorage.getItem('id-dispositivo') }))";
function openImport(id) {
  const acc = S.accounts.find((a) => a.id === id);
  openPanel(`Importar sessão — ${acc ? acc.name : ''}`, (body) => {
    const area = h('textarea', { placeholder: 'Cole aqui (Ctrl+V) o que o comando copiou', style: 'min-height:90px' });
    const msg = h('div', { class: 'row muted' });
    body.replaceChildren(
      h('div', { class: 'box' }, h('h3', {}, 'Para contas que entram pelo Google'),
        h('ol', {},
          h('li', {}, h('button', { onclick: () => act('openGameSite') }, 'Abrir o pokeidle.io no meu navegador'), ' e entre pelo Google, como sempre.'),
          h('li', {}, 'Com o jogo aberto, aperte ', h('b', {}, 'F12'), ' e clique na aba ', h('b', {}, 'Console'), '.'),
          h('li', {}, h('button', { onclick: () => navigator.clipboard.writeText(SNIPPET).then(() => { msg.textContent = 'Comando copiado.'; }) }, 'Copiar comando'),
            ' cole no Console (Ctrl+V) e aperte Enter. Se o navegador pedir, digite ', h('b', {}, 'allow pasting'), ' antes. Isso copia o seu login.'),
          h('li', {}, 'Volte aqui, cole no campo abaixo e clique em ', h('b', {}, 'Importar'), '. Depois feche o jogo no navegador, para as duas conexões não brigarem.')),
        h('div', { class: 'row' }, h('input', { type: 'text', value: SNIPPET, readonly: true, title: 'O comando que o botão copia', style: 'flex:1;font-family:Consolas,monospace', onfocus: (e) => e.target.select() })),
        h('div', { class: 'muted' }, 'Isso é o seu login: não mande esse texto para ninguém. Se você sair da conta no navegador ("Sair de tudo"), a sessão importada também cai.')),
      area,
      h('div', { class: 'row' }, h('button', { class: 'primary', onclick: async () => {
        msg.textContent = 'Importando…';
        const r = await act('importSession', id, area.value);
        area.value = '';
        if (r && r.ok) { msg.textContent = `Sessão importada${r.nick ? ` (${r.nick})` : ''}. Abrindo o jogo…`; setTimeout(closePanel, 1200); }
        else msg.textContent = `Não deu: ${(r && r.error) || 'erro'}`;
      } }, 'Importar')),
      msg);
  });
}

// ───────── importar sessão da Twitch/Kick ─────────
const LIVE_SNIPPET = "copy(JSON.stringify({ site: location.hostname, cookies: document.cookie }))";
function openLivesImport(acc, site) {
  const nome = site === 'twitch' ? 'Twitch' : 'Kick';
  const url = site === 'twitch' ? 'www.twitch.tv' : 'kick.com';
  openPanel(`Importar sessão da ${nome} — ${acc.name}`, (body) => {
    const area = h('textarea', { placeholder: 'Cole aqui (Ctrl+V) o que o comando copiou', style: 'min-height:90px' });
    const msg = h('div', { class: 'row muted' });
    body.replaceChildren(
      h('div', { class: 'box' }, h('h3', {}, `Usar o login da ${nome} do seu navegador`),
        h('ol', {},
          h('li', {}, 'No seu navegador normal, abra ', h('b', {}, url), ` logado na conta da ${nome} que vai juntar os pontos desta conta do jogo.`),
          h('li', {}, 'Aperte ', h('b', {}, 'F12'), ', aba ', h('b', {}, 'Console'), ', cole o comando e Enter (se pedir, digite ', h('b', {}, 'allow pasting'), ' antes).'),
          h('li', {}, 'Cole aqui e clique em Importar.')),
        h('div', { class: 'row' }, h('input', { type: 'text', value: LIVE_SNIPPET, readonly: true, style: 'flex:1;font-family:Consolas,monospace', onfocus: (e) => e.target.select() }),
          h('button', { onclick: () => navigator.clipboard.writeText(LIVE_SNIPPET).then(() => { msg.textContent = 'Comando copiado.'; }) }, 'Copiar comando')),
        h('div', { class: 'muted' }, `São os cookies de login da ${nome}: não mande esse texto para ninguém. Sair da ${nome} no navegador derruba a sessão importada.`)),
      area,
      h('div', { class: 'row' },
        h('button', { onclick: () => openLives() }, '← Voltar'),
        h('button', { class: 'primary', onclick: async () => {
          msg.textContent = 'Importando…';
          const r = await act('lives', 'importSession', acc.id, site, area.value);
          area.value = '';
          if (r && r.ok) { msg.textContent = r.login ? `Pronto: logado na ${nome} (${r.cookies} cookies).` : `Gravei ${r.cookies} cookies, mas o login não apareceu; confira se a aba estava logada.`; if (r.login) setTimeout(openLives, 1200); }
          else msg.textContent = `Não deu: ${(r && r.error) || 'erro'}`;
        } }, 'Importar')),
      msg);
  });
}

// ───────── contas removidas ─────────
function openRemoved() {
  openPanel('Contas removidas', (body) => {
    function draw() {
      body.replaceChildren(
        S.removed.length ? h('table', {}, S.removed.map((a) => h('tr', {},
          h('td', {}, a.name), h('td', { class: 'muted' }, new Date(a.removedAt).toLocaleString('pt-BR')),
          h('td', {}, h('button', { disabled: S.accounts.length >= 4, onclick: () => act('restore', a.id) }, 'Restaurar'), ' ',
            h('button', { onclick: () => { if (confirm(`Apagar de vez os dados de "${a.name}" (login e tudo)? Não tem volta.`)) act('forget', a.id); } }, 'Apagar de vez')))))
          : h('div', { class: 'muted' }, 'Nenhuma conta removida.'),
        h('div', { class: 'box' }, h('h3', {}, 'Atalhos'), h('div', { class: 'muted' }, 'F5 recarrega a conta em foco (a que você clicou por último) · Ctrl+F5 recarrega todas · F11 tela cheia · Ctrl+1…4 amplia uma conta · Esc fecha o painel · duplo clique no nome renomeia')));
    }
    let last = '';
    panel.refresh = () => { const k = JSON.stringify([S.removed, S.accounts.length]); if (k !== last) { last = k; draw(); } };
    panel.refresh();
  });
}

// ───────── ganhos ─────────
function openGains() {
  openPanel('Ganhos', (body) => {
    let data = null;
    let pick = 'all';
    const cols = [['Tempo', (t) => dur(t.ms)], ['Ouro', (t) => short(t.gold)], ['Gastos', (t) => short(t.spent)], ['Líquido/h', (t) => short(t.netH)], ['XP', (t) => short(t.xp)], ['XP/h', (t) => short(t.xpH)],
      ['Abates', (t) => fmt(t.kills)], ['Capturas', (t) => fmt(t.caps)], ['Shinies vistos', (t) => fmt(t.shinySeen)], ['Shinies capturados', (t) => fmt(t.shinies)], ['Drops raros', (t) => fmt(t.rare)]];
    const head = (first) => h('tr', {}, h('th', {}, first), ...cols.map(([c]) => h('th', {}, c)));
    const row = (label, t) => h('tr', {}, h('td', {}, label), ...cols.map(([, f]) => h('td', { class: 'num' }, t ? f(t) : '—')));
    const sum = (list) => {
      const out = { ms: 0, gold: 0, spent: 0, xp: 0, kills: 0, caps: 0, shinySeen: 0, shinies: 0, rare: 0 };
      for (const t of list) if (t) for (const k of Object.keys(out)) out[k] += t[k] || 0;
      // taxa somada: cada conta roda em paralelo, então soma as taxas e não o tempo
      out.goldH = list.reduce((x, t) => x + ((t && t.goldH) || 0), 0) || null;
      out.netH = list.reduce((x, t) => x + ((t && t.netH) || 0), 0) || null;
      out.xpH = list.reduce((x, t) => x + ((t && t.xpH) || 0), 0) || null;
      out.ms = Math.max(0, ...list.map((t) => (t ? t.ms : 0)));
      return out;
    };
    function draw() {
      if (!data) { body.replaceChildren(h('div', { class: 'muted' }, 'carregando…')); return; }
      const names = new Map();
      for (const d of data.days) for (const a of d.accounts) names.set(a.id, a.name);
      for (const a of data.accounts) names.set(a.id, a.name);
      const days = data.days.map((d) => ({ day: d.day, t: pick === 'all' ? sum(d.accounts) : d.accounts.find((a) => a.id === pick) }));
      body.replaceChildren(
        h('div', { class: 'box' }, h('h3', {}, 'Nesta sessão (desde que o deck abriu)'),
          h('table', {}, head('Conta'), data.accounts.map((a) => row(a.name, a.session)), data.accounts.length > 1 ? row(h('b', {}, 'Todas'), sum(data.accounts.map((a) => a.session))) : null)),
        h('div', { class: 'box' }, h('h3', {}, `Hoje (${new Date(data.today + 'T12:00').toLocaleDateString('pt-BR')})`),
          h('table', {}, head('Conta'), data.accounts.map((a) => row(a.name, a.today)), data.accounts.length > 1 ? row(h('b', {}, 'Todas'), sum(data.accounts.map((a) => a.today))) : null)),
        rareBox() || '',
        h('div', { class: 'box' }, h('h3', {}, 'Ouro líquido por dia (últimos 14)'), chart()),
        h('div', { class: 'box' }, h('h3', {}, 'Por dia'),
          h('div', { class: 'row' }, 'Conta:', h('select', { onchange: (e) => { pick = e.target.value; draw(); } },
            h('option', { value: 'all', selected: pick === 'all' ? 'selected' : null }, 'Todas somadas'),
            [...names].map(([id, name]) => h('option', { value: id, selected: pick === id ? 'selected' : null }, name)))),
          days.length ? h('table', {}, head('Dia'), days.map((d) => row(new Date(d.day + 'T12:00').toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' }), d.t)))
            : h('div', { class: 'muted' }, 'Ainda sem dias gravados.'),
          h('div', { class: 'row' }, h('button', { onclick: async () => { const p = await act('exportCsv'); if (p) alert(`Salvo em ${p}`); } }, 'Exportar para planilha (CSV)')),
          h('div', { class: 'muted' }, 'Conta como o próprio jogo conta a sessão de hunt: ouro e XP dos abates e chefes, capturas e shinies. Gastos = pokébolas jogadas e poções e revives usados, pelo preço do NPC. Fica gravado neste PC (history.json), 120 dias.')));
    }
    function rareBox() {
      const byAcc = Object.entries(data.todayRare || {});
      if (!byAcc.length) return null;
      return h('div', { class: 'box' }, h('h3', {}, '💎 Drops raros hoje'),
        byAcc.map(([id, items]) => h('div', { class: 'row' }, h('b', {}, (data.accounts.find((a) => a.id === id) || {}).name || 'conta removida'), ': ',
          Object.entries(items).map(([k, n]) => `${k} ×${n}`).join(' · '))));
    }
    // Barras agrupadas por dia (uma cor por conta), em SVG.
    function chart() {
      const days = data.days.slice(0, 14).reverse();
      if (!days.length) return h('div', { class: 'muted' }, 'Ainda sem dias gravados.');
      const accs = [...new Map(days.flatMap((d) => d.accounts.map((a) => [a.id, a.name]))).entries()];
      const colors = ['#f0a63a', '#5cc8a8', '#6aa8ff', '#e5606a'];
      const W = 900; const H = 160; const pad = 30;
      const max = Math.max(1, ...days.flatMap((d) => d.accounts.map((a) => a.net || 0)));
      const gw = (W - pad) / days.length;
      const bw = Math.min(36, Math.max(3, (gw - 8) / Math.max(1, accs.length)));
      const off = (gw - bw * accs.length) / 2;
      const NS = 'http://www.w3.org/2000/svg';
      const el = (tag, at, text) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(at)) e.setAttribute(k, v); if (text != null) e.textContent = text; return e; };
      const svg = el('svg', { viewBox: `0 0 ${W} ${H + 20}`, width: '100%', height: H + 20 });
      svg.append(el('text', { x: 0, y: 12, fill: '#8a909c', 'font-size': 11 }, short(max)));
      svg.append(el('line', { x1: pad, x2: W, y1: H, y2: H, stroke: '#2a2e37' }));
      days.forEach((d, i) => {
        accs.forEach(([id, name], j) => {
          const a = d.accounts.find((x) => x.id === id);
          const v = Math.max(0, (a && a.net) || 0);
          const bh = (v / max) * (H - 20);
          const r = el('rect', { x: pad + i * gw + off + j * bw, y: H - bh, width: bw - 1, height: bh, fill: colors[j % colors.length], rx: 1 });
          r.append(el('title', {}, `${name} · ${d.day}: ${short(v)} líquido`));
          svg.append(r);
        });
        svg.append(el('text', { x: pad + i * gw + gw / 2, y: H + 14, fill: '#8a909c', 'font-size': 10, 'text-anchor': 'middle' }, d.day.slice(8) + '/' + d.day.slice(5, 7)));
      });
      return h('div', {}, svg, h('div', { class: 'row' }, accs.map(([, name], j) => h('span', { class: 'pill', style: `border-color:${colors[j % colors.length]};color:${colors[j % colors.length]}` }, name))));
    }
    async function load() { data = await act('gains'); draw(); }
    draw();
    load();
    panel.timer = setInterval(load, 5000);
  });
}

// ───────── avisos, reconexão e bandeja ─────────
const ALERTS = [
  ['shinySeen', 'Shiny à vista'], ['shiny', 'Shiny capturado'], ['login', 'Conta caiu na tela de login (sessão expirou)'],
  ['down', 'Conta desconectou'], ['floor', 'Recompra parada no piso de ouro'], ['livesLogin', 'Saiu o login da Twitch/Kick nas lives'],
  ['livesStopped', 'Resgate das lives parado'], ['prey', 'Lembrete do Prey (cartela sem rolar no dia)'],
  ['idle', 'Hunt parada (sem abates)'], ['stock', 'Estoque baixo (recompra desligada)'], ['rare', 'Drop raro (Boss Token, fragmentos, TM, tickets)'],
  ['market', 'Preço de favorito no Market'], ['update', 'Versão nova do deck'],
];
const discordForm = { url: '', msg: '' };
function discordBox(redraw) {
  const f = discordForm;
  const save = async () => {
    const r = await act('setWebhook', f.url);
    f.msg = r && r.error ? r.error : 'Salvo.';
    if (r && r.ok) f.url = '';
    document.activeElement.blur();
    redraw();
  };
  return h('div', { class: 'box' }, h('h3', {}, 'Avisos no celular (Discord)'),
    h('div', { class: 'muted' }, 'No seu servidor do Discord: canal → Editar canal → Integrações → Webhooks → Novo webhook → Copiar URL. Os avisos marcados acima também vão para esse canal, com o nome da conta.'),
    h('div', { class: 'row' }, h('input', { type: 'password', size: 34, value: f.url, placeholder: S.webhook.on ? 'webhook salvo (cole outro para trocar)' : 'cole a URL do webhook',
      oninput: (e) => { f.url = e.target.value; }, onkeydown: (e) => { if (e.key === 'Enter') save(); } }),
      h('button', { class: 'primary', onclick: () => { if (f.url) save(); } }, 'Salvar')),
    S.webhook.on ? h('div', { class: 'row' },
      h('button', { onclick: async () => { const r = await act('testWebhook'); f.msg = r === true ? 'Enviado: confira o canal.' : r; redraw(); } }, 'Testar'),
      h('button', { class: 'ghost', onclick: async () => { await act('setWebhook', ''); f.msg = 'Desligado.'; redraw(); } }, 'Desligar')) : null,
    S.webhook.error || f.msg ? h('div', { class: 'muted' }, S.webhook.error || f.msg) : null);
}
const backupForm = { password: '', again: '', msg: '' };
function backupBox(redraw) {
  const f = backupForm;
  const field = (key, placeholder) => h('input', { type: 'password', size: 24, value: f[key], placeholder, oninput: (e) => { f[key] = e.target.value; } });
  const done = (msg) => { f.msg = msg; f.password = ''; f.again = ''; document.activeElement.blur(); redraw(); };
  const list = (names, text) => (names && names.length ? ` ${text}: ${names.join(', ')}.` : '');
  return h('div', { class: 'box' }, h('h3', {}, 'Backup das contas'),
    h('div', { class: 'muted' }, 'Um arquivo protegido por senha com as contas, os logins (jogo, Twitch e Kick), as configurações e o histórico. Quem tiver o arquivo e a senha entra nas suas contas. Senha esquecida não tem volta.'),
    h('div', { class: 'row' }, field('password', 'senha (8 ou mais)'), field('again', 'repita a senha para salvar')),
    h('div', { class: 'row' },
      h('button', { onclick: async () => {
        if (f.password !== f.again) return done('As duas senhas estão diferentes.');
        const r = await act('backupSave', f.password);
        done(!r ? '' : r.error || `Salvo em ${r.path}.` + list(r.missing, 'Sem o login do jogo (ligue a conta e salve de novo)'));
      } }, 'Salvar backup'),
      h('button', { onclick: async () => {
        if (!f.password) return done('Digite a senha do backup.');
        if (!confirm('Restaurar o backup? As contas dele são atualizadas ou acrescentadas e as configurações passam a ser as do arquivo. Nenhuma conta é apagada e login que está funcionando não é trocado.')) return;
        const r = await act('backupRestore', f.password);
        done(!r ? '' : r.error || `Restauradas: ${r.accounts}.` + list(r.skipped, 'Sem vaga') + list(r.missing, 'Entre de novo no jogo') + list(r.kept, 'Mantive o login atual (no que já estava conectado)'));
      } }, 'Restaurar…')),
    f.msg ? h('div', { class: 'muted' }, f.msg) : null);
}
function openAlerts() {
  openPanel('Avisos, reconexão e bandeja', (body) => {
    let data = null;
    const msg = h('span', { class: 'muted' });
    const upd = h('span', { class: 'muted' });
    const updText = () => { const u = S.update; if (!u) return 'Confere sozinho ao abrir e a cada 6 h.'; if (u.ready) return `A ${u.version} está pronta: botão "Reiniciar para atualizar" na barra.`; if (u.downloading) return `Baixando a ${u.version}… ${u.percent}%.`; if (u.version) return `Tem a ${u.version}: botão "Atualizar" na barra.`; if (u.error) return `Não deu para conferir: ${u.error}.`; return 'Você está na versão mais nova.'; };
    function draw() {
      // Não redesenha por cima de quem está digitando.
      if (body.contains(document.activeElement) && /^(text|password)$/.test(document.activeElement.type)) return;
      upd.textContent = '';
      redrawPanel(body,
        h('div', { class: 'cols' },
          h('div', { class: 'box' }, h('h3', {}, 'Avisos do Windows'),
            ...ALERTS.map(([k, label]) => h('div', { class: 'row' }, chk(label, S.alerts[k], (v) => act('setAlerts', { [k]: v })))),
            h('div', { class: 'row' }, h('button', { onclick: () => act('testAlert') }, 'Testar aviso'),
              h('span', { class: 'muted' }, 'Se não aparecer, confira se as notificações do Windows estão ligadas e o "Não incomodar" desligado.'))),
          h('div', { class: 'box' }, h('h3', {}, 'Reconexão e bandeja'),
            h('div', { class: 'row' }, chk('Reconectar sozinho', S.reconnect, (v) => act('setReconnect', v))),
            h('div', { class: 'muted' }, 'Conta sem conexão por 1 min e meio é recarregada; se continuar, tenta de novo em 3, 5, 10, 15 e 30 min. Não recarrega na tela de login nem quando a conta foi aberta em outro lugar.'),
            h('div', { class: 'row' }, 'Hunt parada: sem abates há', h('input', { type: 'number', min: 1, max: 120, value: S.idle.minutes, style: 'width:60px',
              onchange: (e) => act('setIdle', { minutes: Number(e.target.value) }) }), 'min'),
            h('div', { class: 'row' }, chk('Recarregar a conta quando a hunt parar', S.idle.reload, (v) => act('setIdle', { reload: v }))),
            h('div', { class: 'row' }, chk('Modo leve: conta fora da tela pausa as animações (economiza CPU)', S.light, (v) => act('setLight', v))),
            h('div', { class: 'row' }, chk('Fechar a janela deixa o deck rodando na bandeja', S.tray.closeToTray, (v) => act('setTray', { closeToTray: v }))),
            h('div', { class: 'row' }, chk('Iniciar com o Windows (abre na bandeja, com as contas ligadas)', S.tray.startWithWindows, async (v) => {
              const r = await act('setTray', { startWithWindows: v });
              msg.textContent = r || '';
            }), msg),
            S.tray.packaged ? null : h('div', { class: 'muted' }, 'Iniciar com o Windows só funciona no app instalado.'),
            h('div', { class: 'muted' }, 'Para sair de vez: ícone na bandeja (perto do relógio) → Sair.'),
            h('div', { class: 'row' }, `Versão ${S.version}`, h('button', { onclick: async () => { upd.textContent = 'conferindo…'; await act('checkUpdate'); draw(); } }, 'Procurar versão nova'), upd),
            h('div', { class: 'muted' }, updText()))),
        h('div', { class: 'cols' }, discordBox(draw), backupBox(draw)),
        h('div', { class: 'box' }, h('h3', {}, 'Avisos recentes'),
          h('div', { class: 'log' }, data && data.recent.length
            ? data.recent.map((r) => `${new Date(r.at).toLocaleTimeString('pt-BR')} ${r.title} — ${r.body}${S.alerts[r.kind] === false ? ' (desligado)' : ''}`).join('\n')
            : 'nenhum ainda')));
    }
    async function load() { data = await act('gains'); draw(); }
    draw();
    load();
    let last = '';
    panel.refresh = () => { const k = JSON.stringify([S.alerts, S.reconnect, S.tray, S.idle, S.light, S.update, S.webhook]); if (k !== last) { last = k; draw(); } };
    panel.timer = setInterval(load, 5000);
  });
}
