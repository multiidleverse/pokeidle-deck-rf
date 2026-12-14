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
// As contas desligadas (⏻) também ocupam vaga: o limite é de 4 no total.
function limitMsg() {
  const off = S.accounts.filter((a) => !a.enabled);
  return 'Máximo de 4 contas.' + (off.length ? ` Você tem ${off.length} desligada${off.length > 1 ? 's' : ''} (${off.map((a) => a.name).join(', ')}): ligue no ⏻ para usar, ou remova no ✕ ao lado para liberar a vaga. As removidas ficam na lixeira do menu ⋯ e dá para restaurar.` : ' Remova uma no ✕ para liberar a vaga.');
}
$('#add').onclick = async () => {
  if (S.accounts.length >= 4) { alert(limitMsg()); return; }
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
$('#openHunts').onclick = () => openHunts();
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
  $('#add').classList.toggle('full', S.accounts.length >= 4);
  $('#add').title = S.accounts.length >= 4 ? 'Limite de 4 contas (as desligadas contam). Clique para ver como liberar vaga' : 'Nova conta';
  const on = S.accounts.filter((a) => a.enabled);
  const u = S.update && S.update.version ? S.update : null;
  $('#update').hidden = !u;
  if (u) {
    $('#update').textContent = u.ready ? `⟳ Reiniciar para atualizar (${u.version})`
      : u.downloading ? `⬇ Baixando ${u.version}… ${u.percent}%` : `⬆ Atualizar (${u.version})`;
    $('#update').title = u.ready ? 'Fecha o deck, instala a versão nova e abre de novo'
      : u.downloading ? 'Baixando. Se travar, o clique abre a página da versão no GitHub' : 'Abre a página da versão nova no GitHub';
  }
  $('#muteAll').textContent = on.length && on.every((a) => a.muted) ? '🔊' : '🔇';
  const off = $('#off');
  off.replaceChildren(...S.accounts.filter((a) => !a.enabled).map((a) =>
    h('span', { class: 'offacc' },
      h('button', { class: 'ghost', title: 'Ligar esta conta', onclick: () => act('toggleEnabled', a.id) }, `⏻ ${a.name}`),
      h('button', { class: 'ghost', title: 'Remover (dá para restaurar no ⋯)', onclick: () => { if (confirm(`Remover "${a.name}"? Dá para restaurar depois no menu ⋯.`)) act('remove', a.id); } }, '✕'))));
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

// Texto em três tamanhos; o CSS mostra um só, conforme a largura da célula (largo, médio, estreito).
const v3 = (l, m = l, s = m) => [h('span', { class: 'vl' }, l), h('span', { class: 'vm' }, m), h('span', { class: 'vs' }, s)];
const hhmm = (t) => new Date(t).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
// 185697 → "185,7 mil" (célula estreita: o número inteiro cortava)
const compact = (n) => (n == null || Math.abs(n) < 1e4 || Math.abs(n) >= 1e6 ? short(n) : `${(n / 1e3).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mil`);

function badgeRestock(a) {
  const chip = (cls, title, texts, click = () => openRestock(a.id)) => h('span', { class: `badge ${cls}`, title, onclick: click }, '↻ ', ...texts);
  if (!a.connected) {
    return a.login ? chip('warn', 'Na tela de login. Clique para importar a sessão', v3('na tela de login', 'fazer login', 'login'), () => openImport(a.id))
      : chip('', 'Conectando…', v3('conectando…'));
  }
  if (!a.restock.on) return chip('', 'Recompra desligada', v3('recompra off', 'recompra off', 'off'));
  if (!(S.premium && S.premium.active)) return chip('warn', 'A recompra automática é do MultiIdleVerse Premium', v3('recompra: ⭐ Premium', '⭐ Premium', '⭐'));
  const line = a.restock.last || '';
  const last = line ? line.replace(/^\S+\s/, '') : 'vigiando o estoque';
  const at = /^\d\d:\d\d/.exec(line);
  if (a.restock.paused) return chip('warn', line || 'Recompra parada', v3(`recompra parada: ${last}`, 'recompra parada', 'parada'));
  return chip('ok', line || 'Recompra ligada, vigiando o estoque', v3(`recompra: ${last}`, at ? `recompra ok · ${at[0]}` : 'recompra ok', 'ok'));
}
function badgeBonus(a) {
  if (!a.bonus) return null;
  const all = a.bonus.map((b) => `${b.label} ${b.left}`);
  const more = all.length > 1 ? ` +${all.length - 1}` : '';
  return h('span', { class: 'badge ok', title: ['Bônus das lives ativos:', ...a.bonus.flatMap((b) => b.detail)].join('\n') },
    '⚡ ', ...v3(all.join(' · '), all[0] + more, a.bonus[0].left + more));
}
function badgeLives(a) {
  if (!a.lives) return null;
  const chip = (cls, title, texts) => h('span', { class: `badge ${cls}`, title, onclick: () => openLives() }, '▶ ', ...texts);
  if (a.lives.paused) return chip('warn', 'Lives pausadas', v3(`pausadas até ${hhmm(a.lives.paused)}`, `pausadas até ${hhmm(a.lives.paused)}`, 'pausa'));
  const parts = [];
  const channels = [];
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
    for (const x of s.slots) channels.push({ tag, name: `${x.channel}${x.playing === false ? '⏸' : ''}` });
  }
  const wanted = ['twitch', 'kick'].filter((site) => a.lives[site].wanted);
  const idle = wanted.length && wanted.every((site) => !a.lives[site].login);
  const text = idle ? 'não farma: sem login' : [...flags, ...parts].join(' · ') || 'sem lives no ar';
  const notes = [...why, ...missing.map((name) => `Sem login na ${name} nesta conta`)];
  const n = channels.length;
  const mid = idle ? 'sem login' : flags[0] || (n ? `${channels[0].tag} ${channels[0].name}${n > 1 ? ` +${n - 1}` : ''}` : 'sem lives');
  const tiny = idle ? 'sem login' : flags.length ? 'resgate parado' : n ? `${n} live${n > 1 ? 's' : ''}` : 'sem lives';
  return chip(why.length || idle ? 'warn' : parts.length ? 'ok' : '', [text, ...notes].join('\n'), v3(text, mid, tiny));
}

// Menu ⋯ da conta. É um menu do sistema: um menu em HTML ficaria atrás da tela do jogo.
async function accountMenu(a, idx) {
  const zoom = Math.round((a.zoomNow || 1) * 100);
  const usual = S.layout === 'auto' && !S.focus ? 70 : 100; // o Auto abre em 70%
  const sep = { type: 'separator' };
  const choice = await window.deck.menu([
    { id: 'reload', label: 'Recarregar (F5)' },
    { id: 'import', label: 'Importar sessão…' },
    sep,
    { id: 'zoomIn', label: 'Aumentar zoom' },
    { id: 'zoomOut', label: 'Diminuir zoom' },
    { id: 'zoomReset', label: `Zoom ${usual}% (atual: ${zoom}%)`, enabled: zoom !== usual },
    sep,
    { id: 'left', label: 'Mover para a esquerda', enabled: idx > 0 },
    { id: 'right', label: 'Mover para a direita', enabled: idx < S.accounts.length - 1 },
    sep,
    { id: 'off', label: 'Desligar (fecha o jogo desta conta)' },
    { id: 'remove', label: 'Remover…' },
  ]);
  const run = {
    reload: () => act('reload', a.id), import: () => openImport(a.id),
    zoomIn: () => act('zoom', a.id, 0.1), zoomOut: () => act('zoom', a.id, -0.1), zoomReset: () => act('zoom', a.id, 0),
    left: () => act('move', a.id, -1), right: () => act('move', a.id, 1), off: () => act('toggleEnabled', a.id),
    remove: () => { if (confirm(`Remover "${a.name}"? Dá para restaurar depois no menu ⋯.`)) act('remove', a.id); },
  };
  if (run[choice]) run[choice]();
}

function badgeStats(a) {
  const s = a.stats;
  if (!s) return [];
  const out = [];
  if (s.goldH != null) out.push(h('span', { class: 'stat net', title: `Nesta sessão: ${short(s.netH)} ouro/h líquido (${short(s.goldH)} bruto, menos pokébolas, poções e revives usados) · ${short(s.xpH)} XP/h · ${s.caps} capturas` }, '📈 ', short(s.netH), '/h'));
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
    // Duas faixas quando a célula é estreita: identificação e ferramentas em cima, avisos (badges) embaixo.
    const stats = badgeStats(a);
    c.head.replaceChildren(...[
      h('span', { class: 'hmain' },
        name,
        a.nick && a.nick !== a.name ? h('span', { class: 'nick' }, a.nick) : null,
        h('span', { class: 'stat gold', title: `Ouro: ${fmt(a.gold)}` }, '● ', ...v3(fmt(a.gold), fmt(a.gold), compact(a.gold))),
        h('span', { class: 'stat time', title: 'Tempo jogando nesta sessão' }, '⏱ ', dur(a.playing)),
        ...stats.filter((x) => x.classList.contains('stat'))),
      h('span', { class: 'hsub' },
        ...stats.filter((x) => !x.classList.contains('stat')),
        badgeRestock(a),
        badgeBonus(a),
        badgeLives(a)),
      h('span', { class: 'tools' },
        h('button', { class: 'ghost wide', title: 'Diminuir zoom', onclick: () => act('zoom', a.id, -0.1) }, '−'),
        h('button', { class: 'ghost wide', title: 'Aumentar zoom (atual: ' + Math.round((a.zoomNow || 1) * 100) + '%)', onclick: () => act('zoom', a.id, 0.1) }, '+'),
        h('button', { class: 'ghost', title: a.muted ? 'Ligar o som' : 'Silenciar', onclick: () => act('toggleMute', a.id) }, a.muted ? '🔇' : '🔊'),
        h('button', { class: 'ghost', title: S.focus === a.id ? 'Ver todas' : 'Ampliar', onclick: () => act('focus', a.id) }, S.focus === a.id ? '⤡' : '⤢'),
        h('button', { class: 'ghost mid', title: 'Recarregar (F5 com o jogo da conta em foco)', onclick: () => act('reload', a.id) }, '⟳'),
        h('button', { class: 'ghost', title: 'Mais ações', onclick: () => accountMenu(a, idx) }, '⋯'),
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
const discordLink = (txt) => h('a', { href: '#', onclick: (e) => { e.preventDefault(); act('discordPage'); } }, txt);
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
      h('div', { class: 'muted' }, 'Comunidade, novidades e recompensas: ', discordLink('Discord da MultiIdleVerse'), '.'),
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
    h('div', { class: 'muted' }, 'Quer testar? Entre no ', discordLink('Discord da MultiIdleVerse'), ' e use /presente no canal #comandos: 7 dias de Premium, uma vez por pessoa (conta do Discord com 30+ dias; vagas diárias limitadas).'),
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
function openLives(opts = {}) {
  const SITES = ['twitch', 'kick'];
  const NAME = { twitch: 'Twitch', kick: 'Kick' };
  openPanel('Lives da Twitch e da Kick', async (body) => {
    let c = await act('lives', 'getConfig');
    let tab = opts.tab || 'resumo';
    let sel = opts.acc || (c.accounts[0] && c.accounts[0].id) || null;
    let copy = null; // { part: 'pinned' | 'redeem', ids: Set } enquanto a escolha de contas está aberta
    let logQuery = '';
    let logAcc = '';
    const draft = { twitch: '', kick: '' };
    let watching = null; // { id, site, channel, shot } — a telinha do que a conta assiste
    let addOver = { scope: 'twitch' };

    const save = async () => {
      await act('lives', 'setConfig', { ...c, extras: { twitch: c.extras.twitch.join(' '), kick: c.extras.kick.join(' ') } });
      c = await act('lives', 'getConfig');
      draw();
    };
    const go = (t, id) => { tab = t; if (id) sel = id; copy = null; draw(); };
    const cur = () => c.accounts.find((a) => a.id === sel) || c.accounts[0] || null;
    const siteChannels = (site) => {
      const list = c.official[site].filter((s) => s.active).map((s) => s.channel);
      for (const x of c.extras[site]) if (!list.includes(x)) list.push(x);
      return list;
    };
    const rewardLabel = (key) => (c.rewards.find((r) => r.key === key) || {}).label || key;
    const loginPill = (a, site) => (a.login[site] ? h('span', { class: 'pill' }, 'logado') : h('span', { class: 'pill live' }, 'sem login'));
    const linkPill = (a, site) => h('span', { class: `pill ${a.linked[site] === false ? 'live' : ''}`, title: 'Vínculo da conta do site dentro do jogo' },
      a.linked[site] == null ? 'vínculo: ?' : a.linked[site] ? 'vinculada no jogo' : 'não vinculada no jogo');
    const stoppedOf = (a) => SITES.filter((site) => a.stopped[site]).map((site) => `${NAME[site]}: ${a.stopped[site]}`);
    const sel2 = (value, options, onchange, title) => h('select', { title, onchange: (e) => onchange(e.target.value) },
      options.map(([v, t]) => h('option', { value: v, selected: String(value) === String(v) ? 'selected' : null }, t)));

    // O que precisa de ação: só vale com as lives ligadas.
    function problems() {
      if (!c.on) return [];
      const out = [];
      for (const a of c.accounts) {
        const noLogin = SITES.filter((site) => a.sites[site] && c.perSite[site] > 0 && !a.login[site]);
        if (noLogin.length) out.push({ text: `${a.name}: sem login na ${noLogin.map((s) => NAME[s]).join(' e na ')}, então não farma lá`, btn: 'Entrar', fix: () => go('contas', a.id) });
        for (const site of SITES) {
          if (!a.sites[site]) continue;
          if (a.linked[site] === false) out.push({ text: `${a.name}: ${NAME[site]} não vinculada no jogo (vincule lá)`, btn: 'Ver conta', fix: () => go('contas', a.id) });
          if (a.stopped[site]) out.push({ text: `${a.name}: resgate da ${NAME[site]} parado — ${a.stopped[site]}`, btn: 'Ver conta', fix: () => go('contas', a.id) });
        }
      }
      return out;
    }

    // ───── telinha ao vivo ─────
    async function snap() {
      if (!watching) return;
      const w = watching;
      const r = await act('lives', 'snapshot', w.id, w.site, w.channel);
      if (watching !== w) return;
      w.shot = r; w.tried = true;
      const img = body.querySelector('#watchImg');
      if (img && r) img.src = r.url; else if (!img) draw();
    }
    function watchBox() {
      if (!watching) return null;
      const who = (c.accounts.find((a) => a.id === watching.id) || {}).name || '';
      return h('div', { class: 'box' },
        h('div', { class: 'row' }, h('h3', {}, `Ao vivo: ${watching.channel} (${NAME[watching.site]}, ${who})`), h('button', { onclick: () => { watching = null; draw(); } }, 'Fechar')),
        watching.shot ? h('img', { id: 'watchImg', class: 'watch', src: watching.shot.url }) : h('div', { class: 'muted' }, watching.tried ? 'Esse player não está tocando agora.' : 'Pegando um quadro do player…'),
        h('div', { class: 'muted' }, 'É uma foto do player escondido, atualizada a cada poucos segundos (o player roda a 1 quadro por segundo, sem som).'));
    }

    // ───── aba Resumo ─────
    function slotPills(a, site) {
      const n = c.perSite[site];
      if (!a.sites[site]) return h('span', { class: 'muted' }, 'desligada nesta conta');
      if (!n) return h('span', { class: 'muted' }, 'sem vagas (ajuste na aba Streamers)');
      if (!a.login[site]) return h('span', { class: 'muted' }, 'não farma');
      const live = ((a.live && a.live[site]) || []).slice(0, n);
      const pills = live.map((s) => h('button', { class: `pill ${s.playing ? 'on' : ''}`, title: `${s.why || ''} — clique para ver o que está passando`.replace(/^ — /, ''),
        onclick: () => { watching = { id: a.id, site, channel: s.channel, shot: null }; snap(); draw(); } }, `${s.playing ? '● ' : '○ '}${s.channel}`));
      const free = Math.max(0, n - live.length);
      if (free) pills.push(h('span', { class: 'muted' }, free === 1 ? '1 vaga livre' : `${free} vagas livres`));
      return pills;
    }
    function redeemLine(a) {
      const stopped = stoppedOf(a);
      if (stopped.length) return h('div', { class: 'row warn' }, `Resgate parado — ${stopped.join(' · ')}`);
      if (!a.redeem.on) return h('div', { class: 'row muted' }, 'Resgate sozinho: desligado');
      return h('div', { class: 'row muted' }, `Resgate sozinho: ${rewardLabel(a.redeem.reward)}, ${a.redeem.pack === 'min' ? 'menor pacote' : 'maior pacote'}, ${a.redeem.when === 'ending' ? 'só quando o bônus estiver acabando' : 'assim que o saldo der'}`);
    }
    function summaryCard(a) {
      return h('div', { class: 'box' },
        h('h3', {}, a.name),
        ...SITES.map((site) => h('div', { class: 'row' }, h('b', {}, `${NAME[site]}:`), loginPill(a, site), linkPill(a, site), slotPills(a, site))),
        redeemLine(a),
        h('div', { class: 'row' }, h('button', { onclick: () => go('contas', a.id) }, 'Configurar')));
    }
    function summaryTab() {
      const list = problems();
      return [
        watchBox(),
        h('div', { class: 'box' },
          h('div', { class: 'row' }, chk(h('b', {}, 'Lives ligadas'), c.on, (v) => { c.on = v; save(); }),
            !c.on ? null : h('button', { title: 'Fecha os players por um tempo e volta sozinho', onclick: async () => { await act('lives', 'pause', c.pausedUntil ? 0 : 60); c = await act('lives', 'getConfig'); draw(); } },
              c.pausedUntil ? `Retomar agora (pausadas até ${hhmm(c.pausedUntil)})` : '⏸ Pausar por 1 h'),
            chk('Pegar o baú da Twitch sozinho', c.autoClaim, (v) => { c.autoClaim = v; save(); })),
          h('div', { class: 'muted' }, c.on
            ? 'Os players tocam escondidos e mudos, na sessão de cada conta. Se um canal sai do ar, outro cobre a vaga.'
            : 'As lives estão desligadas: nenhum player abre até você ligar.')),
        list.length ? h('div', { class: 'box alert' }, h('h3', {}, 'Precisa de você'),
          list.map((p) => h('div', { class: 'row' }, p.text, h('button', { onclick: p.fix }, p.btn))),
          h('div', { class: 'muted' }, 'Não quer lives numa conta? Desmarque a Twitch ou a Kick dela em Contas → Login e o aviso some.')) : null,
        c.accounts.length ? h('div', { class: 'cols' }, c.accounts.map(summaryCard)) : h('div', { class: 'muted' }, 'Nenhuma conta ainda.'),
      ];
    }

    // ───── aba Contas ─────
    function copyControl(part, a) {
      const others = c.accounts.filter((x) => x.id !== a.id);
      if (!others.length) return null;
      if (!copy || copy.part !== part) {
        return h('div', { class: 'row' }, h('button', { onclick: () => { copy = { part, ids: new Set(others.map((x) => x.id)) }; draw(); } }, 'Copiar para outras contas…'));
      }
      return h('div', { class: 'row' }, 'Copiar para:',
        others.map((x) => chk(x.name, copy.ids.has(x.id), (v) => { if (v) copy.ids.add(x.id); else copy.ids.delete(x.id); })),
        h('button', { class: 'primary', onclick: () => applyCopy(part, a) }, 'Copiar'),
        h('button', { onclick: () => { copy = null; draw(); } }, 'Cancelar'));
    }
    function applyCopy(part, a) {
      const targets = c.accounts.filter((x) => x.id !== a.id && copy.ids.has(x.id));
      if (!targets.length) return;
      const what = part === 'pinned' ? 'as vagas fixas' : 'a configuração do resgate';
      if (!confirm(`Copiar ${what} de ${a.name} para ${targets.map((t) => t.name).join(', ')}? O que elas têm hoje será trocado.`)) return;
      for (const t of targets) {
        if (part === 'pinned') t.pinned = { twitch: [...a.pinned.twitch], kick: [...a.pinned.kick] };
        else t.redeem = JSON.parse(JSON.stringify(a.redeem));
      }
      copy = null;
      save();
    }
    function loginBox(a) {
      return h('div', { class: 'box' }, h('h3', {}, 'Login'),
        ...SITES.map((site) => h('div', { class: 'row' },
          chk(NAME[site], a.sites[site], (v) => { a.sites[site] = v; save(); }),
          loginPill(a, site), linkPill(a, site),
          h('button', { onclick: () => act('lives', 'login', a.id, site) }, a.login[site] ? 'Trocar login' : `Entrar na ${NAME[site]}`),
          h('button', { title: 'Usar o login do seu navegador normal', onclick: () => openLivesImport(a, site) }, '🔑 Importar'))),
        h('div', { class: 'muted' }, 'Cada conta do jogo junta os pontos da conta da Twitch/Kick que está logada nela: use um login diferente por conta.'));
    }
    function slotsBox(a) {
      return h('div', { class: 'box' }, h('h3', {}, 'Vagas (canal fixo)'),
        ...SITES.map((site) => h('div', { class: 'row' }, h('b', {}, `${NAME[site]}:`),
          c.perSite[site] > 0
            ? Array.from({ length: c.perSite[site] }, (_, i) => sel2(a.pinned[site][i] || '',
              [['', `vaga ${i + 1}: automática`], ...siteChannels(site).map((ch) => [ch, ch])],
              (v) => { a.pinned[site][i] = v || null; save(); }, `Vaga ${i + 1}: fixar canal`))
            : h('span', { class: 'muted' }, 'sem vagas (ajuste na aba Streamers)'))),
        copyControl('pinned', a));
    }
    function redeemBox(a) {
      return h('div', { class: 'box' }, h('h3', {}, 'Resgate automático'),
        stoppedOf(a).map((t) => h('div', { class: 'row warn' }, `Parado — ${t}`)),
        h('div', { class: 'row' },
          chk('Resgatar sozinho', a.redeem.on, (v) => { a.redeem.on = v; save(); }),
          sel2(a.redeem.reward, c.rewards.map((r) => [r.key, r.label]), (v) => { a.redeem.reward = v; save(); }),
          sel2(a.redeem.pack, [['max', 'maior pacote que o saldo paga'], ['min', 'menor pacote']], (v) => { a.redeem.pack = v; save(); }),
          sel2(a.redeem.when === 'ending' ? 'ending' : 'always', [['always', 'assim que o saldo der'], ['ending', 'só quando o bônus estiver acabando']],
            (v) => { a.redeem.when = v; save(); }, 'As horas de bônus se somam: gastar logo não desperdiça')),
        overridesBox(a),
        copyControl('redeem', a));
    }
    function overridesBox(a) {
      const over = a.redeem.over || (a.redeem.over = {});
      const keys = Object.keys(over).sort();
      const scopes = [['twitch', 'Twitch inteira'], ['kick', 'Kick inteira'], ...SITES.flatMap((site) => siteChannels(site).map((ch) => [`${site}:${ch}`, `${NAME[site]} · ${ch}`]))].filter(([k]) => !(k in over));
      const label = (k) => { const [site, ch] = k.split(':'); return ch ? `${NAME[site]} · ${ch}` : `${NAME[site]} inteira`; };
      const base = (k) => ({ ...a.redeem, ...(over[k.split(':')[0]] || {}), ...(k.includes(':') ? {} : {}) });
      return h('div', { class: 'sub' }, h('b', {}, 'Exceções por plataforma ou por canal'),
        h('div', { class: 'muted' }, 'Valem em cima da configuração da conta: a do canal vale mais que a da plataforma. O que você não mudar aqui segue a conta.'),
        keys.map((k) => { const o = over[k]; const eff = { ...base(k), ...o };
          return h('div', { class: 'row' }, h('b', {}, label(k)),
            chk('Resgatar', eff.on, (v) => { o.on = v; save(); }),
            sel2(eff.reward, c.rewards.map((r) => [r.key, r.label]), (v) => { o.reward = v; save(); }),
            sel2(eff.pack, [['max', 'maior pacote'], ['min', 'menor pacote']], (v) => { o.pack = v; save(); }),
            sel2(eff.when === 'ending' ? 'ending' : 'always', [['always', 'assim que o saldo der'], ['ending', 'só quando o bônus estiver acabando']], (v) => { o.when = v; save(); }),
            h('button', { title: 'Voltar a seguir a conta', onclick: () => { delete over[k]; save(); } }, '✕')); }),
        scopes.length ? h('div', { class: 'row' }, sel2(scopes.some(([k]) => k === addOver.scope) ? addOver.scope : scopes[0][0], scopes, (v) => { addOver.scope = v; }),
          h('button', { onclick: () => { const k = scopes.some(([x]) => x === addOver.scope) ? addOver.scope : scopes[0][0]; over[k] = { on: a.redeem.on, reward: a.redeem.reward, pack: a.redeem.pack, when: a.redeem.when === 'ending' ? 'ending' : 'always' }; save(); } }, 'Adicionar exceção')) : null);
    }
    function accountsTab() {
      const a = cur();
      if (!a) return h('div', { class: 'muted' }, 'Nenhuma conta ainda.');
      return [
        h('div', { class: 'row' }, 'Conta:', sel2(a.id, c.accounts.map((x) => [x.id, x.name]), (v) => go('contas', v))),
        loginBox(a), slotsBox(a), redeemBox(a),
      ];
    }

    // ───── aba Streamers ─────
    function officialRow(site) {
      const list = c.official[site];
      if (!list.length) return h('span', { class: 'muted' }, 'ainda sem a lista do jogo (abra uma conta logada)');
      return list.filter((s) => s.active).map((s) => h('span', { class: `pill ${s.live ? 'live' : ''}`, style: 'margin-right:4px' }, `${s.live ? '● ' : ''}${s.name || s.channel}`));
    }
    function extrasRow(site) {
      const add = () => {
        const parts = draft[site].split(/[\s,;]+/).filter(Boolean);
        if (!parts.length) return;
        c.extras[site] = [...c.extras[site], ...parts];
        draft[site] = '';
        save();
      };
      return h('div', { class: 'row' }, h('b', {}, `${NAME[site]}:`),
        c.extras[site].map((ch) => h('span', { class: 'chip' }, ch,
          h('button', { title: 'Tirar este canal', onclick: () => { c.extras[site] = c.extras[site].filter((x) => x !== ch); save(); } }, '✕'))),
        h('input', { type: 'text', placeholder: 'canal ou link', value: draft[site], oninput: (e) => { draft[site] = e.target.value; },
          onkeydown: (e) => { if (e.key === 'Enter') add(); } }),
        h('button', { onclick: add }, 'Adicionar'));
    }
    function streamersTab() {
      const slots = [0, 1, 2, 3, 4].map((n) => [n, n]);
      return [
        h('div', { class: 'box' }, h('h3', {}, 'Vagas por conta'),
          h('div', { class: 'row' }, 'Twitch', sel2(c.perSite.twitch, slots, (v) => { c.perSite.twitch = Number(v); save(); }),
            'Kick', sel2(c.perSite.kick, slots, (v) => { c.perSite.kick = Number(v); save(); })),
          h('div', { class: 'muted' }, 'Quantos players cada conta abre por site. Os canais vêm da lista oficial do jogo (os no ar com o bônus ligado) ou das vagas fixas.')),
        h('div', { class: 'box' }, h('h3', {}, 'Streamers oficiais'),
          ...SITES.map((site) => h('div', { class: 'row' }, h('b', {}, `${NAME[site]}:`), officialRow(site)))),
        h('div', { class: 'box' }, h('h3', {}, 'Canais extras (fora da lista do jogo)'), ...SITES.map(extrasRow)),
      ];
    }

    // ───── aba Registro ─────
    function logLines() {
      const q = logQuery.trim().toLowerCase();
      const name = logAcc ? (c.accounts.find((a) => a.id === logAcc) || {}).name : '';
      const lines = c.log.slice().reverse().filter((l) => (!q || l.toLowerCase().includes(q)) && (!name || l.includes(name)));
      return lines.join('\n') || (c.log.length ? 'nada com esse filtro' : 'nada ainda');
    }
    function logTab() {
      return h('div', { class: 'box' },
        h('div', { class: 'row' },
          h('input', { type: 'text', placeholder: 'Buscar no registro', value: logQuery, oninput: (e) => { logQuery = e.target.value; const l = body.querySelector('.log'); if (l) l.textContent = logLines(); } }),
          sel2(logAcc, [['', 'todas as contas'], ...c.accounts.map((a) => [a.id, a.name])], (v) => { logAcc = v; draw(); })),
        h('div', { class: 'log' }, logLines()));
    }

    function draw() {
      const n = problems().length;
      const tabs = [['resumo', n ? `Resumo (${n})` : 'Resumo'], ['contas', 'Contas'], ['streamers', 'Streamers'], ['registro', 'Registro']];
      const content = { resumo: summaryTab, contas: accountsTab, streamers: streamersTab, registro: logTab }[tab]();
      redrawPanel(body,
        h('div', { class: 'tabs' }, tabs.map(([k, t]) => h('button', { class: tab === k ? 'on' : '', onclick: () => go(k) }, t))),
        ...[content].flat().filter(Boolean));
    }
    draw();
    panel.timer = setInterval(async () => {
      if (document.activeElement && document.activeElement.closest('#panelBody') && document.activeElement.tagName !== 'BUTTON') return;
      c = await act('lives', 'getConfig');
      if (watching) await snap();
      draw();
    }, 3000);
  });
}

// ───────── central ─────────
function openCentral(opts = {}) {
  if (!S.accounts.length) return;
  const SITES = ['twitch', 'kick'];
  const NAME = { twitch: 'Twitch', kick: 'Kick' };
  let tab = opts.tab || 'conta';
  let cur = opts.acc || S.accounts[0].id;
  openPanel('Central das lives', (body) => {
    const datas = {}; // central() de cada conta
    let cfg = null;
    let busy = null; // texto de progresso
    let armed = null; // chave do pacote esperando "Sim / Não"
    const results = {}; // resultado por linha
    const multi = { running: false, armed: false };

    // Só entram as contas com Twitch ou Kick ligados (o que foi desmarcado em Lives → Contas não aparece aqui).
    const eligible = () => {
      if (!cfg) return S.accounts;
      const on = new Set(cfg.accounts.filter((a) => a.sites.twitch || a.sites.kick).map((a) => a.id));
      return S.accounts.filter((a) => on.has(a.id));
    };
    const picker = (selected, onPick) => h('select', { onchange: (e) => onPick(e.target.value) },
      eligible().map((a) => h('option', { value: a.id, selected: a.id === selected ? 'selected' : null }, a.name)));
    const accName = (id) => (S.accounts.find((a) => a.id === id) || {}).name || id;
    const readAt = (d) => {
      let t = 0;
      for (const site of SITES) for (const ch of (d && d.sites[site].channels) || []) if (ch.at > t) t = ch.at;
      return t;
    };
    const ago = (t) => {
      if (!t) return 'nunca lido';
      const m = Math.floor((Date.now() - t) / 60000);
      return m < 1 ? 'lido agora há pouco' : m < 60 ? `lido há ${m} min` : `lido há ${Math.floor(m / 60)} h`;
    };
    const shown = (ch, id, site) => ch.live || (ch.points || 0) > 0 || !!(id && slotOf(id, site, ch.channel)); // só canal no ar, com saldo ou sendo assistido
    // Canais que alguma conta está assistindo agora (vagas dos players).
    const watchedKeys = () => {
      const set = new Set();
      for (const a of (cfg ? cfg.accounts : [])) for (const site of SITES) for (const s of (a.live && a.live[site]) || []) if (s.playing) set.add(`${site}:${s.channel}`);
      return set;
    };
    // O que esta conta está assistindo agora e o que o resgate sozinho faz em cada canal.
    const slotOf = (id, site, channel) => { const a = cfg && cfg.accounts.find((x) => x.id === id); return a && ((a.live && a.live[site]) || []).find((s) => s.channel === channel) || null; };
    const autoOf = (id, site, channel) => {
      const a = cfg && cfg.accounts.find((x) => x.id === id);
      if (!a) return null;
      const over = a.redeem.over || {};
      const key = `${site}:${channel}`;
      const eff = { ...a.redeem, ...(over[site] || {}), ...(over[key] || {}) };
      return { eff, from: key in over ? 'canal' : site in over ? 'plataforma' : 'conta', mine: key in over };
    };
    async function setAuto(id, site, channel, value) {
      const a = cfg.accounts.find((x) => x.id === id);
      const over = a.redeem.over = a.redeem.over || {};
      const key = `${site}:${channel}`;
      if (value === '') delete over[key];
      else if (value === 'off') over[key] = { ...(over[key] || {}), on: false };
      else over[key] = { ...(over[key] || {}), on: true, reward: value };
      await act('lives', 'setConfig', { ...cfg, extras: { twitch: cfg.extras.twitch.join(' '), kick: cfg.extras.kick.join(' ') } });
      cfg = await act('lives', 'getConfig');
      draw();
    }
    const cleanTitle = (t) => t.replace(/pok[eé]idle/ig, '').replace(/[-–|:]+/g, ' ').replace(/\s+/g, ' ').trim();
    async function loadOne(id, refresh) { datas[id] = await act('lives', 'central', id, refresh); }
    async function load(refresh, ids) {
      const list = ids || [cur];
      for (let i = 0; i < list.length; i++) {
        if (refresh) { busy = list.length > 1 ? `Lendo ${accName(list[i])} (${i + 1} de ${list.length})…` : 'Lendo os canais…'; draw(); }
        await loadOne(list[i], refresh);
      }
      cfg = await act('lives', 'getConfig');
      const ok = eligible();
      if (ok.length && !ok.some((a) => a.id === cur)) { cur = ok[0].id; if (!datas[cur]) await loadOne(cur, false); }
      busy = null;
      draw();
    }
    const autoLine = (id) => {
      const a = cfg && cfg.accounts.find((x) => x.id === id);
      if (!a) return null;
      const labels = (cfg.rewards || []).reduce((m, r) => { m[r.key] = r.label; return m; }, {});
      const stop = a.stopped.twitch || a.stopped.kick;
      const txt = !a.redeem.on ? 'Resgate sozinho: desligado' : `Resgate sozinho: ligado (${labels[a.redeem.reward] || a.redeem.reward}, ${a.redeem.pack === 'min' ? 'menor' : 'maior'} pacote)`;
      return h('div', { class: 'row muted' }, txt, stop ? h('span', { class: 'pill' }, `parado: ${a.stopped.twitch || a.stopped.kick}`) : null);
    };

    // ───── aba Por conta ─────
    function packs(site, ch, kind) {
      if (!ch.rewards) return h('span', { class: 'muted' }, '—');
      const list = ch.rewards[kind] || [];
      if (!list.length) return h('span', { class: 'muted' }, 'não tem');
      return list.map((r) => {
        const afford = ch.points != null && ch.points >= r.cost && !r.blocked;
        const key = `${cur}:${site}:${ch.channel}:${kind}:${r.id}`;
        if (armed === key) {
          return h('span', { class: 'chip' }, `Resgatar por ${fmt(r.cost)}?`,
            h('button', { class: 'primary', onclick: async () => {
              armed = null;
              results[`${cur}:${site}:${ch.channel}`] = 'resgatando…'; draw();
              const out = await act('lives', 'redeem', cur, site, ch.channel, kind, r.id);
              results[`${cur}:${site}:${ch.channel}`] = out && out.redeemed ? 'Resgatado ✓' : `Não deu: ${(out && out.error) || 'sem resposta'}`;
              await loadOne(cur, false); draw();
            } }, 'Sim'),
            h('button', { onclick: () => { armed = null; draw(); } }, 'Não'));
        }
        return h('button', { class: `pack ${afford ? 'afford' : ''}`, disabled: !afford, title: r.blocked || r.title, onclick: () => { armed = key; draw(); } },
          `${cleanTitle(r.title)} · ${fmt(r.cost)}`);
      });
    }
    function autoLine2(site, ch) {
      // Sem pontos e sem player tocando, não há o que resgatar: nada para configurar aqui.
      if (!((ch.points || 0) > 0 || slotOf(cur, site, ch.channel))) return null;
      const x = autoOf(cur, site, ch.channel);
      if (!x) return null;
      const labels = (cfg.rewards || []).reduce((m, rw) => { m[rw.key] = rw.label; return m; }, {});
      const sel = !x.mine ? '' : x.eff.on ? x.eff.reward : 'off';
      return h('div', { class: 'auto-line' }, h('span', { class: x.eff.on ? 'on-txt' : 'muted' }, x.eff.on ? `⚡ resgata ${labels[x.eff.reward] || x.eff.reward} sozinho` : 'resgate sozinho desligado'),
        h('span', { class: 'muted' }, x.mine ? ' (só este canal)' : x.from === 'plataforma' ? ` (regra da ${NAME[site]})` : ' (regra da conta)'),
        h('select', { title: 'Resgate sozinho neste canal', onchange: (e) => setAuto(cur, site, ch.channel, e.target.value) },
          [['', 'automático'], ['off', 'não resgatar'], ...(cfg.rewards || []).map((rw) => [rw.key, `resgatar ${rw.label}`])].map(([v, tx]) => h('option', { value: v, selected: v === sel ? 'selected' : null }, tx))));
    }
    function contaTab() {
      const d = datas[cur];
      const kids = [h('div', { class: 'row' }, 'Conta:', picker(cur, (v) => { cur = v; armed = null; load(false); }),
        h('button', { class: 'primary', disabled: !!busy, onclick: () => load(true) }, busy || 'Atualizar saldos'),
        h('span', { class: 'muted' }, ago(readAt(d)), ' · atualiza sozinha a cada 10 min')), autoLine(cur)];
      if (!d) return kids;
      for (const site of SITES) {
        const s = d.sites[site];
        const watchedNow = (ch) => { const sl = slotOf(cur, site, ch.channel); return sl ? (sl.playing ? 2 : 1) : 0; };
        const chans = s.channels.filter((ch) => shown(ch, cur, site)).sort((a, b) => watchedNow(b) - watchedNow(a) || (b.live ? 1 : 0) - (a.live ? 1 : 0) || (b.points || 0) - (a.points || 0));
        kids.push(h('div', { class: 'box' }, h('h3', {}, NAME[site], s.login ? '' : ' — sem login nesta conta'),
          chans.length ? h('table', {},
            h('tr', {}, h('th', {}, 'Canal'), h('th', {}, 'Pontos'), ...d.rewards.map((r) => h('th', {}, r))),
            chans.map((ch) => h('tr', { class: watchedNow(ch) === 2 ? 'watching' : '' },
              h('td', {}, ch.live ? h('span', { class: 'pill live' }, '● ao vivo') : null, ' ', ch.name || ch.channel,
                watchedNow(ch) === 2 ? h('span', { class: 'pill on', title: 'O player desta conta está tocando este canal' }, '▶ assistindo') : watchedNow(ch) === 1 ? h('span', { class: 'pill', title: 'O player está abrindo' }, 'abrindo…') : null,
                autoLine2(site, ch),
                ch.error ? h('div', { class: 'muted' }, ch.error) : null,
                results[`${cur}:${site}:${ch.channel}`] ? h('div', { class: 'muted' }, results[`${cur}:${site}:${ch.channel}`]) : null),
              h('td', { class: 'num' }, fmt(ch.points)),
              ...d.rewards.map((_, kind) => h('td', { class: 'packs' }, packs(site, ch, kind)))))) : h('div', { class: 'muted' }, d.rewards && s.channels.length ? 'nenhum canal no ar nem com pontos' : 'sem canais (a lista vem do jogo)')));
      }
      return kids;
    }

    // ───── aba Todas as contas ─────
    function matrixRows() {
      const rows = new Map();
      for (const a of eligible()) {
        const d = datas[a.id];
        for (const site of SITES) for (const ch of (d ? d.sites[site].channels : [])) {
          const k = `${site}:${ch.channel}`;
          if (!rows.has(k)) rows.set(k, { key: k, site, channel: ch.channel, name: ch.name || ch.channel, live: false, cells: {} });
          const r = rows.get(k);
          r.live = r.live || ch.live;
          r.any = r.any || shown(ch, a.id, site);
          r.cells[a.id] = { points: ch.points, login: d.sites[site].login, ch };
        }
      }
      return [...rows.values()].filter((r) => r.any).sort((a, b) => a.site.localeCompare(b.site) || (b.live ? 1 : 0) - (a.live ? 1 : 0) || a.name.localeCompare(b.name));
    }
    const sel2opt = (value, options, onchange) => h('select', { onchange: (e) => onchange(e.target.value) },
      options.map(([v, t]) => h('option', { value: v, selected: String(v) === String(value) ? 'selected' : null }, t)));
    function todasTab() {
      const rows = matrixRows();
      const unread = eligible().filter((a) => !readAt(datas[a.id]));
      const val = (c) => (c && c.login && c.points) || 0;
      const colTotal = (id) => rows.reduce((s, r) => s + val(r.cells[id]), 0);
      const kids = [h('div', { class: 'row' },
        h('button', { class: 'primary', disabled: !!busy || multi.running, onclick: () => load(true, eligible().map((a) => a.id)) }, busy || 'Atualizar todas'),
        h('span', { class: 'muted' }, unread.length ? `Sem leitura: ${unread.map((a) => a.name).join(', ')}` : 'Todas as contas já foram lidas nesta sessão.'))];
      if (!rows.length) { kids.push(h('div', { class: 'muted' }, 'Nada lido ainda: clique em "Atualizar todas".')); return kids; }
      kids.push(h('div', { class: 'box' }, h('table', {},
        h('tr', {}, h('th', {}, 'Canal'), ...eligible().map((a) => h('th', {}, a.name)), h('th', {}, 'Total')),
        rows.map((r) => h('tr', {},
          h('td', {}, h('span', { class: 'muted' }, `${NAME[r.site]} `), r.live ? h('span', { class: 'pill live' }, '●') : null, ' ', r.name),
          ...eligible().map((a) => { const c = r.cells[a.id]; return h('td', { class: `num ${c && c.login ? '' : 'muted'}` }, c && c.login ? fmt(c.points) : '—'); }),
          h('td', { class: 'num' }, h('b', {}, fmt(eligible().reduce((s, a) => s + val(r.cells[a.id]), 0)))))),
        h('tr', {}, h('td', {}, h('b', {}, 'Total da conta')), ...eligible().map((a) => h('td', { class: 'num' }, h('b', {}, fmt(colTotal(a.id))))), h('td', {})))));
      return kids;
    }

    function draw() {
      const kids = [h('div', { class: 'tabs' }, [['conta', 'Por conta'], ['todas', 'Todas as contas']].map(([k, t]) => h('button', { class: tab === k ? 'on' : '', onclick: () => { tab = k; armed = null; if (k === 'todas') load(false, eligible().map((a) => a.id)); else draw(); } }, t))),
        ...[tab === 'conta' ? contaTab() : todasTab()].flat().filter(Boolean)];
      redrawPanel(body, ...kids);
    }
    load(false, tab === 'todas' ? eligible().map((a) => a.id) : [cur]);
    let lastReal = Date.now();
    panel.timer = setInterval(async () => {
      if (busy || multi.running || armed || multi.armed) return;
      const ids = tab === 'todas' ? eligible().map((a) => a.id) : [cur];
      if (Date.now() - lastReal >= 10 * 60 * 1000) { lastReal = Date.now(); await load(true, ids); return; }
      if (document.activeElement && document.activeElement.closest('#panelBody') && document.activeElement.tagName === 'SELECT') return;
      await load(false, ids);
    }, 15000);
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
        h('button', { onclick: () => openLives({ tab: 'contas', acc: acc.id }) }, '← Voltar'),
        h('button', { class: 'primary', onclick: async () => {
          msg.textContent = 'Importando…';
          const r = await act('lives', 'importSession', acc.id, site, area.value);
          area.value = '';
          if (r && r.ok) { msg.textContent = r.login ? `Pronto: logado na ${nome} (${r.cookies} cookies).` : `Gravei ${r.cookies} cookies, mas o login não apareceu; confira se a aba estava logada.`; if (r.login) setTimeout(() => openLives({ tab: 'contas', acc: acc.id }), 1200); }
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
// ───────── Hunts: lista de áreas e ficha, no jeito do mapa do jogo (lista + ficha), com o medido ao lado ─────────
const TYPE_PT = { NORMAL: 'Normal', FIRE: 'Fogo', WATER: 'Água', ELECTRIC: 'Elétrico', GRASS: 'Planta', ICE: 'Gelo', FIGHTING: 'Lutador', POISON: 'Veneno', GROUND: 'Terra', FLYING: 'Voador', PSYCHIC: 'Psíquico', BUG: 'Inseto', ROCK: 'Pedra', GHOST: 'Fantasma', DRAGON: 'Dragão', DARK: 'Sombrio', STEEL: 'Aço', FAIRY: 'Fada' };
const TYPE_COLOR = { NORMAL: '#9a9a8a', FIRE: '#e8602c', WATER: '#4a8ee8', ELECTRIC: '#d8b21a', GRASS: '#5aa83c', ICE: '#6ac8c8', FIGHTING: '#b8382c', POISON: '#9a4aa8', GROUND: '#c8a850', FLYING: '#8a9ae8', PSYCHIC: '#e84a88', BUG: '#9aa81c', ROCK: '#a89838', GHOST: '#6a4a88', DRAGON: '#5a38e8', DARK: '#6a5040', STEEL: '#9a9ab8', FAIRY: '#e89ac8' };
const typeChip = (t, mult) => h('span', { class: 'tp', style: `background:${TYPE_COLOR[t] || '#666'}` }, TYPE_PT[t] || t, mult != null ? ` ${multLabel(mult)}` : null);
const multLabel = (m) => (m === 0 ? '×0' : m <= 0.25 ? '×¼' : m <= 0.5 ? '×½' : m >= 4 ? '×4' : '×2');

const huntPrefs = { raw: false, aoe: false, day: '', metric: 'xp' }; // valem enquanto o deck está aberto
const huntIcons = {}; // ícones já recebidos: reabrir o painel não começa do zero
function openHunts() {
  openPanel('Hunts: onde caçar', (body) => {
    const view = { id: null, q: '', onlyOpen: true, min: '', max: '', type: '', mode: 'do', col: 'xp', desc: true, sel: null, advice: null, adviceRaw: null, icons: { ...huntIcons }, region: '', msg: '', ...huntPrefs };
    // Estimativa do deck: com os boosts da conta (VIP, guilda, evento) ou crua, sem nenhum bônus. O medido sempre é com boosts.
    const estXp = (i) => (view.metric === 'gold' ? estGold(i) : view.raw && i.estXpRaw != null ? i.estXpRaw : i.estXp);
    const estXpTr = (i) => (view.raw && i.estXpTrRaw != null ? i.estXpTrRaw : i.estXpTr);
    const estGold = (i) => (view.raw && i.estGoldRaw != null ? i.estGoldRaw : i.estGold);
    const shownXp = (i) => (view.raw || view.metric === 'gold' ? estXp(i) : i.xpH ?? i.guess ?? estXp(i));
    const unit = () => (view.metric === 'gold' ? 'ouro/h' : 'XP/h');
    // AoE e tipo do dia mudam o tempo por abate; refazemos XP/h e ouro/h a partir do que o motor mandou por abate.
    const calc = (i, model) => {
      if (!i.sim || !model || !i.perKill || i.ttk == null) return i;
      let ttk = i.ttk;
      let risk = i.risk;
      if (view.day && i.types.includes(view.day)) { ttk *= model.dayHp; risk = risk == null ? null : risk * model.dayRisk; }
      const kph = 3600 / ((view.aoe ? model.aoeBase : model.segBase) + (view.aoe ? model.aoePorTtk : model.segPorTtk) * ttk);
      const pk = i.perKill;
      const by = (v) => (v == null ? null : Math.round(v * kph));
      return { ...i, ttk: Math.round(ttk * 10) / 10, risk, estKills: Math.round(kph), estXp: by(pk.xp) ?? i.estXp, estXpTr: by(pk.xpTr) ?? i.estXpTr, estGold: by(pk.gold) ?? i.estGold,
        estXpRaw: by(pk.xpRaw), estXpTrRaw: by(pk.xpTrRaw), estGoldRaw: by(pk.goldRaw) };
    };
    const derive = (adv) => {
      if (!adv) return adv;
      const items = adv.items.map((i) => calc(i, adv.model));
      const simOpen = items.filter((i) => i.open && i.sim && i.estXp > 0);
      const safe = simOpen.filter((i) => i.risk == null || i.risk < 10);
      const topSim = (safe.length ? safe : simOpen).slice().sort((a, b) => estXp(b) - estXp(a))[0] || null;
      return { ...adv, items, topSim };
    };
    const regionName = (r) => (r ? r.charAt(0).toUpperCase() + r.slice(1).toLowerCase() : '');
    const rate = (v) => (v == null ? '—' : short(v));
    const pct = (v) => (v == null ? '—' : `${Math.round(v * 100)}%`);
    const STATS = [['hp', 'HP'], ['atk', 'Ataque'], ['def', 'Defesa'], ['spAtk', 'Atq. esp.'], ['spDef', 'Def. esp.'], ['speed', 'Veloc.']];
    const accountsBar = h('div', { class: 'hl-accs' });
    const me = h('div', { class: 'hl-me' });
    const sugg = h('div', { class: 'hl-sugg' });
    const list = h('div', { class: 'hl-list' });
    const ficha = h('div', { class: 'hl-ficha' });
    // Ícone da espécie: vem da página do jogo; enquanto não chega, um quadradinho.
    const icon = (lt, px = 32) => (lt && view.icons[lt]
      ? h('img', { class: 'pk-ico', src: view.icons[lt], width: px, height: px, alt: '' })
      : h('span', { class: 'pk-ico empty', style: `width:${px}px;height:${px}px` }));
    const needIcons = async () => {
      const a = cur();
      const want = new Set();
      if (a && a.current && a.current.pk && a.current.pk.lt) want.add(a.current.pk.lt);
      for (const i of (view.advice && view.advice.items) || []) if (i.lt) want.add(i.lt);
      // A lista inteira de hunts (não só as sugestões): cada linha mostra o ícone.
      for (const r of ((a && a.rows) || [])) if (r && r.lt) want.add(String(r.lt));
      for (const r of ((view.adviceRaw && view.adviceRaw.list) || [])) if (r && r.lt) want.add(String(r.lt));
      const miss = [...want].filter((k) => !view.icons[k]);
      clearTimeout(iconTimer);
      if (!miss.length) return;
      const got = await act('icons', miss);
      if (got && Object.keys(got).length) { Object.assign(view.icons, got); Object.assign(huntIcons, got); drawMe(); drawSugg(); drawList(); drawFicha(); }
      // O que ainda falta chega do jogo em até 1 s por relatório: confere de novo logo, sem esperar os 5 s da tela.
      if (miss.some((k) => !view.icons[k]) && iconTries++ < 90) iconTimer = setTimeout(needIcons, 1000);
    };
    let iconTimer = null;
    let iconTries = 0;
    const refresh = async () => {
      const all = await act('hunts', view.id);
      if (!view.id) view.id = (all.find((a) => a.current) || all[0] || {}).id || null;
      const a = all.find((x) => x.id === view.id);
      if (a && a.advice) { view.adviceRaw = a.advice; view.advice = derive(a.advice); }
      view.all = all;
      drawAccounts();
      drawMe();
      drawRegions();
      drawSugg();
      drawList();
      drawFicha();
      needIcons();
    };
    const drawAccounts = () => accountsBar.replaceChildren(...view.all.map((a) => h('button', { class: `toggle${a.id === view.id ? ' on' : ''}`, onclick: () => { view.id = a.id; view.advice = null; view.adviceRaw = null; view.sel = null; view.msg = ''; refresh(); } }, a.name)));
    const cur = () => (view.all || []).find((x) => x.id === view.id) || null;

    // ───── seu pokémon agora ─────
    const drawMe = () => {
      const a = cur();
      const c = a && a.current;
      if (!a) return me.replaceChildren();
      if (!c) return me.replaceChildren(h('div', { class: 'muted' }, 'Esta conta está fora de hunt ou desconectada.'));
      const pk = c.pk || {};
      const trainer = c.trainer || (view.advice && view.advice.level) || null;
      const st = pk.stats;
      const max = st ? Math.max(...STATS.map(([k]) => st[k] || 0), 1) : 1;
      me.replaceChildren(...[
        h('div', { class: 'me-head' }, icon(pk.lt, 56),
          h('div', {}, h('div', { class: 'hl-nome' }, pk.name || pk.species || 'Pokémon ativo', pk.shiny ? ' ✨' : ''),
            h('div', { class: 'muted' }, pk.species && pk.species !== pk.name ? `${pk.species} · ` : '', `nível ${pk.level ?? '—'}`),
            h('div', { class: 'hl-chips' }, ...(pk.types || []).map((t) => typeChip(t)))),
          h('div', { class: 'me-lv' }, h('div', {}, h('b', {}, trainer ?? '—'), h('span', { class: 'muted' }, ' nível do personagem')),
            h('div', {}, h('b', {}, pk.level ?? '—'), h('span', { class: 'muted' }, ' nível do pokémon')),
            h('div', { class: 'muted' }, `Caçando: ${c.name || c.slug}${c.level ? ` (nv ${c.level})` : ''}`))),
        st ? h('div', { class: 'me-stats' }, STATS.map(([k, label]) => h('div', { class: 'me-stat', title: `${label}: ${fmt(st[k])}` },
          h('span', {}, label), h('b', {}, fmt(st[k])), h('i', { style: `--w:${Math.round(((st[k] || 0) / max) * 100)}%` }))))
          : h('div', { class: 'muted' }, 'Os stats aparecem quando o jogo informar os dados do pokémon.'),
        a.iconDbg && ((pk.lt && !view.icons[pk.lt]) || ((view.advice && view.advice.items) || []).some((i) => i.lt && !view.icons[i.lt])) ? h('div', { class: 'muted' }, `Ícones: módulos ${a.iconDbg.mods}, ${a.iconDbg.ok} prontos, ${a.iconDbg.vazios} sem desenho, ${a.iconDbg.cache} no deck${a.iconDbg.erro ? `, erro: ${a.iconDbg.erro}` : ''}`) : null].filter(Boolean));
    };

    // ───── onde farmar ─────
    // Aviso fixo no topo do painel (cor e ícone por estado), que some sozinho; o botão mostra o andamento.
    const msgBox = h('div', { class: 'hl-toast hide', role: 'status' });
    let msgTimer = null;
    const showMsg = (text, kind = 'info', ms = 0) => {
      clearTimeout(msgTimer);
      msgBox.className = `hl-toast ${kind}`;
      msgBox.replaceChildren(h('span', { class: 'ico' }, kind === 'ok' ? '✓' : kind === 'bad' ? '✕' : kind === 'wait' ? '…' : 'i'), h('span', {}, text));
      if (ms) msgTimer = setTimeout(() => msgBox.classList.add('hide'), ms);
    };
    const hereSlug = () => { const a = cur(); return a && a.current ? a.current.slug : null; };
    const goHunt = async (i, ev) => {
      if (ev) ev.stopPropagation();
      if (!view.id || view.going) return;
      view.going = i.slug;
      drawList(); drawFicha();
      showMsg(`Pedindo ao jogo para ir caçar em ${i.name}…`, 'wait');
      const r = await act('huntGo', view.id, i.slug);
      let ok = false;
      if (!r) showMsg('Sem resposta do deck.', 'bad', 12000);
      else if (!r.ok) showMsg(`Não deu para ir a ${i.name}: ${r.why || 'o jogo não deixou'}.`, 'bad', 12000);
      else if (r.already) { ok = true; showMsg(`Esta conta já está caçando em ${i.name}.`, 'info', 6000); }
      else if (r.done) { ok = true; showMsg(`Pronto: agora caçando em ${i.name}.`, 'ok', 8000); }
      else {
        // O jogo ainda não confirmou: confere por alguns segundos antes de desistir.
        showMsg(`Pedido enviado para ${i.name}; esperando o jogo confirmar (a troca de hunt tem espera)…`, 'wait');
        for (let n = 0; n < 8 && !ok; n++) { await new Promise((res) => setTimeout(res, 1000)); await refresh(); ok = hereSlug() === i.slug; }
        if (ok) showMsg(`Pronto: agora caçando em ${i.name}.`, 'ok', 8000);
        else showMsg(`O jogo não confirmou a troca para ${i.name}. Pode estar em espera; tente de novo em alguns segundos.`, 'bad', 12000);
      }
      view.going = null;
      if (ok) { view.sel = i.slug; view.flash = i.slug; setTimeout(() => { view.flash = null; drawList(); }, 2500); }
      await refresh();
    };
    const goBtn = (i, cls) => {
      if (hereSlug() === i.slug) return h('span', { class: 'go-here', title: 'Esta conta está caçando aqui' }, '✓ aqui');
      const busy = view.going === i.slug;
      return h('button', { class: cls + (busy ? ' busy' : ''), disabled: !!view.going, title: 'Leva esta conta para esta hunt, como no mapa do jogo', onclick: (ev) => goHunt(i, ev) }, busy ? 'Indo…' : cls === 'primary' ? 'Ir caçar aqui' : 'Ir caçar');
    };
    const ttkTxt = (v) => (v == null ? '—' : v < 0.1 ? '<0,1 s' : `${String(v).replace('.', ',')} s`);
    const riskTxt = (v) => (v == null ? '—' : v < 3 ? 'baixo' : v < 10 ? 'médio' : 'alto');
    const drawSugg = () => {
      const a = cur();
      const d = view.advice;
      if (!a) return sugg.replaceChildren();
      if (!a.current) return sugg.replaceChildren();
      if (!d) return sugg.replaceChildren(h('div', { class: 'muted' }, 'Calculando a estimativa do jogo (leva até 1 min)…'));
      const value = (i) => shownXp(i) ?? 0;
      const open = d.items.filter((i) => i.open);
      const top = open.slice().sort((x, y) => value(y) - value(x))[0] || null;
      const card = (title, i, note) => (i ? h('button', { class: 'hl-pick', onclick: () => { view.sel = i.slug; view.q = ''; drawList(); drawFicha(); } },
        h('span', { class: 'muted' }, title), h('span', { class: 'pick-row' }, icon(i.lt, 28), h('b', {}, i.name)),
        h('span', { class: 'muted' }, `nv ${i.level} · ${view.raw || view.metric === 'gold' ? rate(estXp(i)) : i.xpH != null ? rate(i.xpH) : i.guess != null ? `~${rate(i.guess)}` : rate(estXp(i))} ${unit()}${view.raw && view.metric === 'xp' ? ' (cru)' : ''}`), note ? h('span', { class: 'muted' }, note) : null) : null);
      const picks = [
        card('Melhor medida com este pokémon', d.best, d.best ? `aproveitamento ${pct(d.best.eff)}` : null),
        card('Para testar', d.next, 'estimativa do jogo; se o aproveitamento cair, volte'),
        d.topSim ? card('Melhor para o seu pokémon (simulado)', d.topSim, `mata em ${ttkTxt(d.topSim.ttk)} · risco ${riskTxt(d.topSim.risk)} · estimado, confirme medindo`)
          : card('Maior estimativa do jogo', top && (!d.best || top.slug !== d.best.slug) ? top : null, top && top.xpH == null ? 'só nível e nº de monstros: não vê se o seu pokémon derrota ou aguenta; teste antes de confiar' : null),
      ].filter(Boolean);
      const line = !d.best ? 'Ainda sem hunt medida com este pokémon (precisa de 10 min em uma hunt).'
        : d.topLevel != null && d.best.level >= d.topLevel ? 'Você já está na hunt mais alta liberada.' : '';
      sugg.replaceChildren(...[h('div', { class: 'hl-sec' }, 'Onde farmar'), picks.length ? h('div', { class: 'hl-picks' }, ...picks) : null, line ? h('div', { class: 'muted' }, line) : null].filter(Boolean));
    };

    const visible = () => {
      const d = view.advice;
      if (!d) return [];
      const q = view.q.trim().toLowerCase();
      const min = Number(view.min) || 0;
      const max = Number(view.max) || Infinity;
      const rows = d.items.filter((i) => (!view.onlyOpen || i.open) && (!view.region || i.region === view.region) && i.level >= min && i.level <= max
        && (!q || i.name.toLowerCase().includes(q) || i.species.some((s) => s.toLowerCase().includes(q)))
        && (!view.type || (view.mode === 'do' ? i.types.includes(view.type) : view.mode === 'fraca' ? i.weak.some((w) => w.tipo === view.type) : i.resist.some((w) => w.tipo === view.type))));
      const key = { name: (i) => i.name.toLowerCase(), level: (i) => i.level, type: (i) => i.types[0] || '', xp: (i) => (!i.sim && view.advice && view.advice.simPk ? -1 : shownXp(i)), eff: (i) => (i.eff == null ? -1 : i.eff), ttk: (i) => (i.ttk == null ? Infinity : i.ttk), risk: (i) => (i.risk == null ? Infinity : i.risk) }[view.col];
      const s = view.desc ? -1 : 1;
      return rows.sort((a, b) => { const x = key(a), y = key(b); return (x < y ? -1 : x > y ? 1 : 0) * s || b.level - a.level; });
    };
    const drawList = () => {
      const d = view.advice;
      if (!d) return list.replaceChildren(h('div', { class: 'muted pad' }, 'A lista aparece quando a estimativa estiver pronta.'));
      const rows = visible();
      const a = cur();
      const head = (col, label) => h('th', { class: `hl-th${view.col === col ? ' on' : ''}`, title: 'Ordenar; clique de novo para inverter', onclick: () => { if (view.col === col) view.desc = !view.desc; else { view.col = col; view.desc = col !== 'name' && col !== 'type'; } drawList(); } }, label, view.col === col ? (view.desc ? ' ▼' : ' ▲') : '');
      list.replaceChildren(h('table', { class: 'gains hl-table' },
        h('thead', {}, h('tr', {}, head('name', 'Área'), head('level', 'Nv'), head('type', 'Tipo'), head('xp', view.metric === 'gold' ? 'Ouro/h' : 'XP/h'), head('ttk', 'Mata em'), head('risk', 'Risco'), head('eff', 'Aprov.'), h('th', { title: 'Shiny vistos por hora, só medido pelo deck (não há estimativa)' }, 'Shiny'), h('th', {}, ''))),
        h('tbody', {}, rows.length ? rows.map((i) => h('tr', { class: `${view.flash === i.slug ? 'flash ' : ''}${i.slug === view.sel ? 'sel' : ''}${a && a.current && a.current.slug === i.slug ? ' here' : ''}${i.open ? '' : ' locked'}`, onclick: () => { view.sel = i.slug; drawList(); drawFicha(); } },
          h('td', { class: 'hl-area' }, icon(i.lt, 28), h('span', {}, i.name, a && a.current && a.current.slug === i.slug ? h('span', { class: 'hl-tag', title: 'Onde esta conta está caçando' }, 'aqui') : null,
            d.best && d.best.slug === i.slug ? h('span', { class: 'hl-tag ok', title: 'Melhor hunt medida com este pokémon' }, 'melhor') : null, d.next && d.next.slug === i.slug ? h('span', { class: 'hl-tag', title: 'Próxima para testar' }, 'testar') : null)),
          h('td', {}, i.level), h('td', {}, ...i.types.map((t) => typeChip(t))),
          h('td', { class: !i.sim && i.xpH == null && i.guess == null && d.simPk ? 'muted' : '', title: i.xpH != null ? 'medido pelo deck' : i.guess != null ? 'palpite: estimativa × razão real/estimado' : i.sim ? 'simulado pelo deck com o seu pokémon' : d.simPk ? 'sem dados do monstro para simular: é a estimativa do jogo, que ignora se o seu pokémon derrota' : 'estimativa do jogo' }, view.raw || view.metric === 'gold' ? (!i.sim && d.simPk ? `(${rate(estXp(i))})` : rate(estXp(i))) : i.xpH != null ? rate(i.xpH) : i.guess != null ? `~${rate(i.guess)}` : !i.sim && d.simPk ? `(${rate(estXp(i))})` : rate(estXp(i))),
          h('td', { title: i.sim ? 'tempo estimado do seu pokémon para derrotar um monstro' : '' }, i.sim ? ttkTxt(i.ttk) : '—'),
          h('td', { class: i.sim && i.risk >= 10 ? 'risk-hi' : '', title: i.sim ? 'chance aproximada de cair; só uma ordem de grandeza' : '' }, i.sim ? riskTxt(i.risk) : '—'),
          h('td', {}, pct(i.eff)),
          h('td', { class: i.shiny && i.shiny.label ? '' : 'muted', title: i.shiny && i.shiny.label ? `Shinies vistos nesta hunt, medido pelo deck (${dur(i.shiny.ms)}); capturados: ${i.shiny.capLabel}` : 'Sem medição de shiny aqui (precisa de 10 min)' }, i.shiny && i.shiny.label ? `✨ ${i.shiny.label}` : '—'),
          h('td', {}, i.open && a ? goBtn(i, 'go-btn') : null))) : [h('tr', {}, h('td', { colspan: 9, class: 'muted' }, 'Nenhuma área passa nesses filtros.'))])));
    };
    const drawFicha = () => {
      const d = view.advice;
      const i = d && d.items.find((x) => x.slug === view.sel);
      if (!i) return ficha.replaceChildren(h('div', { class: 'muted' }, 'Clique numa área da lista para ver a ficha: quanto rende por hora, fraquezas e o que o deck mediu.'));
      const line = (label, v) => h('div', { class: 'ha-linha' }, h('span', {}, label), h('b', {}, v));
      const chips = (arr, mult) => (arr.length ? h('div', { class: 'hl-chips' }, ...arr.map((w) => typeChip(w.tipo, mult ? w.mult : null))) : h('div', { class: 'muted' }, 'Nenhum'));
      ficha.replaceChildren(
        h('div', { class: 'me-head' }, icon(i.lt, 48), h('div', {}, h('div', { class: 'hl-nome' }, i.name), h('div', { class: 'muted' }, `Nv ${i.level}${i.region ? ` · ${i.region}` : ''}${i.open ? '' : ' · ainda travada'}`))),
        i.types.length ? h('div', { class: 'hl-chips' }, ...i.types.map((t) => typeChip(t))) : null,
        i.species.length ? h('div', { class: 'muted' }, i.species.join(', ')) : null,
        i.open && cur() ? goBtn(i, 'primary') : null,
        i.sim ? line('Mata em (estimado)', ttkTxt(i.ttk)) : null, i.sim ? line('Risco (aproximado)', riskTxt(i.risk)) : null,
        line(`XP treinador / hora (${view.raw ? 'cru' : 'com boosts'})`, estXpTr(i) != null ? short(estXpTr(i)) : '—'), line(`XP pokémon / hora (${view.raw ? 'cru' : 'com boosts'})`, short(estXp(i))), line(`Ouro / hora (${view.raw ? 'cru' : 'com boosts'})`, short(estGold(i))),
        i.estXpRaw != null && i.estXp > 0 ? line('Seus boosts de XP', `×${(i.estXp / Math.max(1, i.estXpRaw)).toFixed(2).replace('.', ',')}`) : null,
        h('div', { class: 'ha-sec' }, 'Fraco a (×2 / ×4)'), chips(i.weak, true),
        h('div', { class: 'ha-sec' }, 'Resiste a (×½ / ×¼ / ×0)'), chips(i.resist, true),
        h('div', { class: 'ha-sec' }, 'Medido pelo deck, com este pokémon'),
        i.xpH != null ? h('div', {}, line('XP / hora', short(i.xpH)), line('Líquido com loot / hora', short(i.netH)), line('Abates / hora', short(i.killsH)),
          line('Aproveitamento', pct(i.eff)), line('Amostra', dur(i.ms)),
          i.shiny && i.shiny.label ? line('✨ Shiny vistos', `${i.shiny.label}${i.shiny.h == null ? '' : ` (${i.shiny.seen} em ${dur(i.shiny.ms)})`}`) : null,
          i.shiny && i.shiny.label ? line('✨ Shiny capturados', i.shiny.capLabel) : null,
          i.shiny && i.shiny.label ? h('div', { class: 'ha-nota' }, 'Shiny só medido: contagem real durante a caça, sem estimativa. Poucos shinies dão taxa enganosa; por isso aparece "N em X h" até juntar 5.') : null)
          : h('div', { class: 'muted' }, i.ms > 0 ? `Só ${dur(i.ms)} medidos; precisa de 10 min.` : 'Ainda não caçou aqui com este pokémon.', i.guess != null ? ` Palpite: ~${short(i.guess)} de XP/h.` : ''),
        h('div', { class: 'ha-nota' }, i.sim ? 'Simulação do deck: o seu pokémon ativo contra os monstros da hunt, com os seus boosts. É estimativa; a medida real (10 min) manda.' : 'Estimativa do jogo com os seus boosts ativos. Ela só usa o nível da hunt e a quantidade de monstros, não sabe se o seu pokémon aguenta.'));
    };
    const typeSel = h('select', { onchange: (e) => { view.type = e.target.value; drawList(); } }, h('option', { value: '' }, 'Todos os tipos'), ...Object.keys(TYPE_PT).map((t) => h('option', { value: t }, TYPE_PT[t])));
    const modeSel = h('select', { onchange: (e) => { view.mode = e.target.value; drawList(); } }, h('option', { value: 'do' }, 'Do tipo'), h('option', { value: 'fraca' }, 'Fraca a'), h('option', { value: 'forte' }, 'Forte contra'));
    const keep = () => Object.assign(huntPrefs, { raw: view.raw, aoe: view.aoe, day: view.day, metric: view.metric });
    const redo = () => { view.advice = derive(view.adviceRaw); drawRegions(); drawSugg(); drawList(); drawFicha(); keep(); };
    const metricBtns = h('span', { class: 'hl-grp seg' }, [['xp', 'XP/h'], ['gold', 'Ouro/h']].map(([k, label]) => h('button', { class: `toggle${view.metric === k ? ' on' : ''}`, onclick: (e) => { view.metric = k; view.col = 'xp'; [...e.target.parentNode.children].forEach((b) => b.classList.toggle('on', b === e.target)); redo(); } }, label)));
    const daySel = h('select', { title: 'Tipo do dia: os monstros desse tipo ficam bem mais fortes (como no /hunt de referência)', onchange: (e) => { view.day = e.target.value; redo(); } }, h('option', { value: '' }, 'nenhum'), ...Object.keys(TYPE_PT).map((t) => h('option', { value: t, selected: view.day === t ? 'selected' : null }, TYPE_PT[t])));
    const regionBar = h('div', { class: 'hl-regions' });
    const drawRegions = () => {
      const d = view.advice;
      if (!d) return regionBar.replaceChildren();
      const pool = d.items.filter((i) => !view.onlyOpen || i.open);
      const best = (arr) => arr.reduce((m, i) => Math.max(m, shownXp(i) || 0), 0);
      const regs = [...new Set(pool.map((i) => i.region).filter(Boolean))];
      const chip = (key, label, arr) => h('button', { class: `toggle${view.region === key ? ' on' : ''}`, onclick: () => { view.region = key; drawRegions(); drawList(); } }, label, ' ', h('span', { class: 'muted' }, short(best(arr))));
      regionBar.replaceChildren(h('span', { class: 'muted' }, 'Região'), chip('', 'Todas', pool), ...regs.map((r) => chip(r, regionName(r), pool.filter((i) => i.region === r))));
    };
    const filters = h('div', { class: 'hl-filters' },
      metricBtns,
      h('input', { type: 'search', placeholder: 'Buscar área ou pokémon…', oninput: (e) => { view.q = e.target.value; drawList(); } }),
      h('span', { class: 'hl-grp' }, 'Nível', h('input', { type: 'number', min: 1, placeholder: 'de', style: 'width:64px', oninput: (e) => { view.min = e.target.value; drawList(); } }), '–',
        h('input', { type: 'number', min: 1, placeholder: 'até', style: 'width:64px', oninput: (e) => { view.max = e.target.value; drawList(); } })),
      h('span', { class: 'hl-grp' }, modeSel, typeSel),
      h('label', { class: 'hl-chk' }, h('input', { type: 'checkbox', checked: true, onchange: (e) => { view.onlyOpen = e.target.checked; drawRegions(); drawList(); } }), ' só as liberadas'),
      h('label', { class: 'hl-chk', title: 'Cru = sem VIP, guilda, evento nem loot: o número para comparar com outras fontes. O medido pelo deck é sempre com boosts.' }, h('input', { type: 'checkbox', checked: view.raw, onchange: (e) => { view.raw = e.target.checked; redo(); } }), ' XP cru (sem boosts)'),
      h('label', { class: 'hl-chk', title: 'Marque se o seu pokémon tem o disco de AoE (mais monstros por golpe, mais abates por hora)' }, h('input', { type: 'checkbox', checked: view.aoe, onchange: (e) => { view.aoe = e.target.checked; redo(); } }), ' AoE'),
      h('span', { class: 'hl-grp' }, 'Tipo do dia', daySel));
    body.replaceChildren(accountsBar, msgBox, me, sugg, h('div', { class: 'hl-sec' }, 'Todas as áreas'), filters, regionBar, h('div', { class: 'hl-grid' }, list, ficha));
    refresh();
    panel.timer = setInterval(refresh, 5000);
  });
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
