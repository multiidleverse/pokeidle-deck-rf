// Autoteste. Imprime uma linha JSON por checagem e sai com código 0 se tudo passou.
//  game:   contra o jogo falso (test/fake-game.mjs): hook do socket, relatório, recompra, eco, menos
//          animações, ULTRA, lista de streamers, remover/restaurar.
//  real:   abre o pokeidle.io de verdade numa conta nova e diz o que a página mostrou.
//  player: abre um player da Twitch escondido e mede se o vídeo anda.
const { net } = require('electron');

// e2e com o servidor de licenças e um Mercado Pago falso (repositório multiidleverse-premium, test/e2e-deck.mjs)
const PREMIUM = !!process.env.DECK_PREMIUM_EMAIL;
const fakeMp = (what) => net.fetch(`${process.env.DECK_PREMIUM_FAKE_MP}/__${what}`, { method: 'POST' }).then((r) => r.json());
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms, step = 250) {
  const end = Date.now() + ms;
  while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch { /* tenta de novo */ } await sleep(step); }
  return null;
}

async function run(ctx) {
  const results = [];
  const check = (name, ok, detail) => {
    results.push({ name, ok: !!ok, detail });
    process.stdout.write(JSON.stringify({ name, ok: !!ok, detail }) + '\n');
  };
  try {
    // o resto do autoteste fala com a interface mesmo fora da janela, então isto precisa de checagem própria
    check('interface dentro da janela', ctx.win().contentView.children.includes(ctx.ui()));
    if (ctx.mode === 'game') await game(ctx, check);
    else if (ctx.mode === 'real') await real(ctx, check);
    else if (ctx.mode === 'player') await player(ctx, check, 'twitch');
    else if (ctx.mode === 'player-kick') await player(ctx, check, 'kick');
    else if (ctx.mode === 'ui') await shots(ctx, check);
    else if (ctx.mode === 'hidden') await hidden(ctx, check);
  } catch (e) {
    check('exceção', false, String((e && e.stack) || e));
  }
  const failed = results.filter((r) => !r.ok).length;
  process.stdout.write(JSON.stringify({ done: true, passed: results.length - failed, failed }) + '\n');
  ctx.app.exit(failed ? 1 : 0);
}

const js = (ctx, id, code) => ctx.views.get(id).view.webContents.executeJavaScript(code);

async function game(ctx, check) {
  const { actions, views } = ctx;
  const a = actions.add('Conta A');
  const b = actions.add('Conta B');
  actions.restockSet(a, { on: true, goldFloor: 1000, potions: { on: true, id: 0, keep: 500, below: 100 },
    revives: { on: false }, balls: { on: true, id: 4, keep: 1000, below: 200 } });

  const both = await until(() => [a, b].every((id) => views.get(id) && views.get(id).report && views.get(id).report.connected), 20000);
  check('hook do socket: as duas contas recebem o welcome', both, [a, b].map((id) => views.get(id) && views.get(id).report && views.get(id).report.nick));
  const r = views.get(a).report || {};
  check('relatório traz nick e ouro', r.nick === 'treinador1' || r.nick === 'treinador2', { nick: r.nick, gold: r.gold });
  check('não está na tela de login', r.login === false);

  // Sem o Premium a recompra fica salva mas não compra; o estoque baixo avisa mesmo com ela "ligada".
  await sleep(6000);
  const none = await (await net.fetch(`${process.env.DECK_FAKE}/buys`)).json();
  const sum0 = views.get(a).report.restock || {};
  check('sem o Premium: a recompra não compra', none.length === 0 && sum0.premium === false, none);
  check('sem o Premium: a página não traz a lógica de compra', !(await js(ctx, a, 'String(window.__deckGame.configure)')).includes('shop.buy')
    && !ctx.injectSource.includes('shop.buy') && !ctx.injectSource.includes('auto.set'));
  const st0 = ctx.state().premium;
  check('sem o Premium: estado mostra inativo', st0 && st0.active === false && st0.linked === false, st0);
  const bad = await actions.premiumActivate('MIV-AAAA-BBBB-CCCC-DDDD');
  const badFmt = await actions.premiumActivate('lixo');
  check('ativação: chave errada dá erro sem travar', bad && bad.error && badFmt && /formato/.test(badFmt.error), { bad, badFmt });
  if (!PREMIUM) process.stdout.write(JSON.stringify({ info: 'recompra premium não testada aqui: rode o e2e do repositório multiidleverse-premium' }) + '\n');
  else await premiumBuys(ctx, check, a);
  await afterRestock(ctx, check, a, b);
}

// Com o Premium (e2e): ativa pela compra e confere as compras no jogo falso.
async function premiumBuys(ctx, check, a) {
  const { actions, views } = ctx;
  const co = await actions.premiumCheckout(process.env.DECK_PREMIUM_EMAIL);
  const st0 = ctx.state().premium;
  check('assinar: abre o checkout, recebe a chave e fica esperando o Pix', co && co.ok && /^MIV(-[A-Z2-9]{4}){4}$/.test(co.key) && st0.waiting && !st0.active, { co, st0 });
  const early = await actions.premiumActivate(co.key);
  check('sem o Pix pago a chave não ativa', early && early.code === 'unpaid', early);
  const paid = await fakeMp('pay');
  const on = await until(() => ctx.state().premium.active, 10000);
  const st1 = ctx.state().premium;
  check('Pix pago: o deck ativa sozinho, com a chave e 30 dias', paid.ok && on && !st1.waiting && st1.key === co.key && st1.email === process.env.DECK_PREMIUM_EMAIL
    && Math.abs(st1.paidUntil - (Date.now() + 30 * 864e5)) < 120000 && !st1.renewSoon, st1);
  const loaded = await until(() => views.get(a).report && views.get(a).report.restock && views.get(a).report.restock.premium, 5000);
  check('módulo premium carregado na página já aberta', loaded);

  const buys = await until(async () => {
    const list = await (await net.fetch(`${process.env.DECK_FAKE}/buys`)).json();
    return list.length >= 2 ? list : null;
  }, 20000);
  check('recompra comprou poção e pokébola', buys && buys.some((x) => x.kind === 'item') && buys.some((x) => x.kind === 'ball'), buys);
  const potionBuy = buys && buys.find((x) => x.kind === 'item');
  // Ultra Potion: 40 por 400 de cura útil (700 de espaço) = 0,1/HP; Ultimate: 150 por 700 úteis = 0,21/HP.
  check('poção escolhida pelo custo-benefício (Ultra) e na quantidade certa', potionBuy && potionBuy.id === 202 && potionBuy.qty === 495, potionBuy);
  const ballBuy = buys && buys.find((x) => x.kind === 'ball');
  check('pokébola até o alvo', ballBuy && ballBuy.id === 4 && ballBuy.qty === 950, ballBuy);
  check('só a conta com recompra ligada comprou', buys && buys.every((x) => x.who === buys[0].who));
  await sleep(6000);
  const after = await (await net.fetch(`${process.env.DECK_FAKE}/buys`)).json();
  check('não compra de novo depois de repor', after.length === buys.length, after.length);
  const sum = views.get(a).report.restock;
  check('resumo da recompra com registro', sum && sum.log && sum.log.some((l) => l.includes('comprou')), sum && sum.log);
}

// Reembolso (e2e, no fim): o servidor revoga, o deck descarrega o módulo e para de comprar.
async function premiumRevoke(ctx, check, a) {
  const { actions, views } = ctx;
  const r = await fakeMp('refund');
  await actions.premiumSync(true);
  const st = ctx.state().premium;
  const off = await until(() => views.get(a).report && views.get(a).report.restock && views.get(a).report.restock.premium === false, 5000);
  const before = (await (await net.fetch(`${process.env.DECK_FAKE}/buys`)).json()).length;
  const cfg = JSON.parse(JSON.stringify(ctx.config.restock(a)));
  actions.restockSet(a, { ...cfg, on: true, balls: { on: true, id: 4, keep: 3000, below: 2999 } });
  await sleep(6000);
  const after = (await (await net.fetch(`${process.env.DECK_FAKE}/buys`)).json()).length;
  actions.restockSet(a, cfg);
  check('reembolso: o Premium cai, o módulo sai da página e não compra mais', r && r.ok && st && !st.active && !st.linked && off && after === before,
    { st, off: !!off, before, after });
}

async function afterRestock(ctx, check, a, b) {
  const { actions, views } = ctx;

  // Eco: clique de verdade na conta A, repetido na B, sem voltar.
  actions.setEcho(true);
  const pos = await js(ctx, a, `(() => { const r = document.querySelector('#btn-count').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  const wc = views.get(a).view.webContents;
  // o clique sintético usa pixels da view, não da página: o layout Auto abre em 70% de zoom
  const zf = wc.getZoomFactor();
  pos.x *= zf; pos.y *= zf;
  wc.focus();
  wc.sendInputEvent({ type: 'mouseDown', x: Math.round(pos.x), y: Math.round(pos.y), button: 'left', clickCount: 1 });
  wc.sendInputEvent({ type: 'mouseUp', x: Math.round(pos.x), y: Math.round(pos.y), button: 'left', clickCount: 1 });
  await sleep(2500);
  const ca = await js(ctx, a, 'window.count');
  const cb = await js(ctx, b, 'window.count');
  check('eco: clique na A repete na B, uma vez só', ca === 1 && cb === 1, { a: ca, b: cb });
  actions.setEcho(false);
  wc.focus();
  wc.sendInputEvent({ type: 'mouseDown', x: Math.round(pos.x), y: Math.round(pos.y), button: 'left', clickCount: 1 });
  wc.sendInputEvent({ type: 'mouseUp', x: Math.round(pos.x), y: Math.round(pos.y), button: 'left', clickCount: 1 });
  await sleep(2500);
  const off = { a: await js(ctx, a, 'window.count'), b: await js(ctx, b, 'window.count') };
  check('eco desligado: clique na A não chega na B', off.a === 2 && off.b === 1, off);

  actions.setMotion(true);
  await sleep(300);
  const reduce = await js(ctx, a, `[matchMedia('(prefers-reduced-motion: reduce)').matches, getComputedStyle(document.querySelector('.spin')).animationName]`);
  check('menos animações: matchMedia e CSS', reduce[0] === true && reduce[1] === 'none', reduce);
  actions.setMotion(false);

  actions.setUltra(true);
  const ultra = await until(() => js(ctx, a, `document.documentElement.classList.contains('modo-ultra')`), 6000);
  await sleep(800);
  check('ULTRA liga pelo interruptor do jogo', ultra);
  const modal = await js(ctx, a, "document.querySelector('#modal').classList.contains('hidden')");
  check('ULTRA não deixa as Configurações abertas', modal === true, modal);

  const lc = ctx.lives.action('getConfig');
  check('lista de streamers oficiais lida do jogo', lc.official.twitch.length === 2 && lc.official.twitch[0].channel === 'canala' && lc.official.kick.length === 1, lc.official);
  check('vínculo da Twitch/Kick lido do jogo', ctx.lives._debug.linked.get(`${a}:twitch`) === true && ctx.lives._debug.linked.get(`${a}:kick`) === false, [...ctx.lives._debug.linked]);

  actions.remove(b);
  check('remover fecha a conta', !views.has(b) && ctx.config.data.removed.some((x) => x.id === b));
  actions.restore(b);
  const back = await until(() => views.get(b) && views.get(b).report && views.get(b).report.connected, 15000);
  check('restaurar volta com o jogo', back);

  const acc = (id, on) => ({ id, sites: { twitch: on, kick: on }, pinned: { twitch: [], kick: [] }, redeem: { on: false, reward: 'xp', pack: 'max' } });
  await ctx.lives.action('importSession', a, 'twitch', JSON.stringify({ site: 'www.twitch.tv', cookies: 'auth-token=fake-para-vagas' }));
  ctx.lives.action('setConfig', { on: true, perSite: { twitch: 2, kick: 1 }, autoClaim: false, extras: { twitch: '', kick: '' }, accounts: [acc(a, true), acc(b, true)] });
  const slotsA = await until(() => { const m = ctx.lives._debug.slots.get(a); return m && m.twitch[0] && m.twitch[0].win ? m : null; }, 8000);
  const tw = slotsA ? slotsA.twitch.map((x) => x.channel) : null;
  check('lives: conta A toca o oficial no ar (canala); canalb fora do ar não; kick sem bônus ligado não', slotsA && tw[0] === 'canala' && !tw[1] && !slotsA.kick.some((x) => x.channel), slotsA && { twitch: tw, kick: slotsA.kick.map((x) => x.channel) });
  check('lives: conta B sem login na Twitch/Kick não abre player', !ctx.lives._debug.slots.has(b));
  const lsum = ctx.state().accounts.find((x) => x.id === a).lives;
  check('lives: resumo para o cabeçalho', lsum && lsum.twitch.slots.length === 1 && lsum.twitch.login === true && lsum.kick.login === false, lsum);
  check('lives: resumo diz quem falta entrar', lsum && lsum.kick.wanted === true && lsum.twitch.stopped === null, lsum);
  const badges = await until(async () => {
    const t = await ctx.ui().webContents.executeJavaScript("[...document.querySelectorAll('.head .badge')].map((x) => x.textContent).filter((x) => x.startsWith('▶'))");
    return t.some((x) => x.includes('canala')) && t.some((x) => x.includes('não farma: sem login')) ? t : null;
  }, 6000);
  check('lives: cabeçalho mostra o canal de A e que B não farma', !!badges, badges);
  const ui = (code) => ctx.ui().webContents.executeJavaScript(code);
  const bonusBadge = await until(() => ui("[...document.querySelectorAll('.head .badge')].some((x) => x.textContent.startsWith('⚡ XP '))"), 6000);
  check('cabeçalho mostra o bônus ativo', !!bonusBadge);
  ctx.lives.action('pause', 60);
  const paused = await until(() => ui("[...document.querySelectorAll('.head .badge')].some((x) => x.textContent.startsWith('▶ pausadas até'))"), 6000);
  check('lives: pausar fecha os players e o cabeçalho avisa', !!paused && ctx.lives._debug.slots.size === 0);
  ctx.lives.action('pause', 0);
  check('lives: retomar reabre', !!(await until(() => ctx.lives._debug.slots.has(a), 6000)));
  ctx.lives.action('setConfig', { on: false, perSite: { twitch: 2, kick: 1 }, autoClaim: false, extras: { twitch: '', kick: '' }, accounts: [] });
  await sleep(500);
  check('lives: desligar fecha os players', ctx.lives._debug.slots.size === 0);

  const bad = await actions.importSession(a, 'lixo');
  check('importar sessão: recusa texto errado', bad && bad.error, bad);
  const imp = await actions.importSession(a, JSON.stringify({ sessao: JSON.stringify({ nick: 'teste', token: 'tok-de-teste-123' }), dispositivo: 'disp-teste-123' }));
  await sleep(3000);
  const ls = await js(ctx, a, "[JSON.parse(localStorage.getItem('sessao')).nick, localStorage.getItem('id-dispositivo')]");
  check('importar sessão grava sessao e id-dispositivo e recarrega', imp && imp.ok && ls[0] === 'teste' && ls[1] === 'disp-teste-123', { imp, ls });
  await until(() => views.get(a).report && views.get(a).report.connected, 10000);

  const wrong = await ctx.lives.action('importSession', a, 'twitch', JSON.stringify({ site: 'kick.com', cookies: 'session_token=x' }));
  check('importar Twitch: recusa cookies de outro site', wrong && wrong.error, wrong);
  const twi = await ctx.lives.action('importSession', a, 'twitch', JSON.stringify({ site: 'www.twitch.tv', cookies: 'auth-token=abc123fake; unique_id=dev123; login=teste; lixo com espaço=1' }));
  const ses = require('electron').session.fromPartition('persist:acc-' + a);
  const got = (await ses.cookies.get({ domain: 'twitch.tv' })).map((c) => c.name).sort();
  check('importar Twitch grava os cookies na conta e conta como logado', twi && twi.ok && twi.login && got.includes('auth-token') && got.includes('unique_id') && !got.some((n) => n.includes(' ')), { twi, got });
  const kk = await ctx.lives.action('importSession', a, 'kick', JSON.stringify({ site: 'kick.com', cookies: 'session_token=abc%7Cdef; XSRF-TOKEN=zz' }));
  check('importar Kick', kk && kk.ok && kk.login, kk);
  const other = (await require('electron').session.fromPartition('persist:acc-' + b).cookies.get({ domain: 'twitch.tv' })).length;
  check('importar não vaza para a outra conta', other === 0, other);

  await watchChecks(ctx, check, a, b);

  const st = ctx.state();
  check('estado para a interface', st.accounts.length === 2 && st.accounts.every((x) => x.connected), st.accounts.map((x) => ({ name: x.name, gold: x.gold })));
  if (PREMIUM) await premiumRevoke(ctx, check, a);
}

// Ganhos, avisos, Prey, reconexão, tela de login, histórico, ações em massa e F5.
async function watchChecks(ctx, check, a, b) {
  const { actions, views, watch, notifyLog } = ctx;
  const who = (id) => Number(String((views.get(id).report || {}).nick || '').replace('treinador', ''));
  const emit = async (id, k, extra = '') => (await net.fetch(`${process.env.DECK_FAKE}/emit?who=${who(id)}&k=${k}${extra}`)).text();
  const ses = (id) => (watch.report().accounts.find((x) => x.id === id) || {}).session || {};
  const told = (text) => notifyLog.filter((n) => n.title.includes(text));
  await until(() => views.get(a).report && views.get(a).report.connected && views.get(b).report && views.get(b).report.connected, 15000);

  for (let i = 0; i < 3; i++) await emit(a, 'kill');
  const g = await until(() => (ses(a).kills >= 3 ? ses(a) : null), 5000);
  check('ganhos: 3 abates somam XP e ouro dos eventos', g && g.kills === 3 && g.xp === 300 && g.gold === 750, g);
  const today = (watch.report().accounts.find((x) => x.id === a) || {}).today;
  check('ganhos: o dia soma igual', today && today.kills === 3 && today.gold === 750, today);
  const huntNow = (actions.hunts().find((x) => x.id === a) || {}).current;
  const advice = await until(() => (actions.hunts(a).find((x) => x.id === a) || {}).advice, 90000, 1000);
  check('hunts: a estimativa vem do módulo do jogo (import na página) e a hunt acima do nível fica de fora',
    !!advice && advice.items.filter((i) => i.open).map((i) => i.slug).join() === 'caverna,floresta' && advice.items.find((i) => i.slug === 'caverna').estXp === 20000, advice);
  check('hunts: a página informa a hunt atual e o pokémon ativo', !!huntNow && huntNow.slug === 'floresta' && huntNow.name === 'Floresta' && huntNow.pk.name === 'Charizard', huntNow);

  await emit(a, 'shiny');
  await until(() => told('Shiny à vista').length, 4000);
  await sleep(1500);
  check('aviso: shiny à vista, uma vez por shiny (2 pokébolas)', told('Shiny à vista').length === 1 && ses(a).shinySeen === 1, told('Shiny'));
  await emit(a, 'caught');
  await until(() => told('Shiny capturado').length && ses(a).caps === 1, 4000);
  check('aviso: shiny capturado, com nome e nível', told('Shiny capturado').length === 1 && /Pikachu.*12/.test(told('Shiny capturado')[0].body) && ses(a).shinies === 1 && ses(a).caps === 1, told('Shiny capturado'));

  const pr = await until(() => told('Prey: Conta A').length, 8000);
  check('Prey: 1 de 2 cartelas rolada e lembrete uma vez por conta', pr && told('Prey: Conta A').length === 1 && told('Prey: Conta B').length === 1 && /1 cartela/.test(told('Prey: Conta A')[0].body) && JSON.stringify(watch.brief(a).prey) === '{"done":1,"total":2}', { told: told('Prey'), prey: watch.brief(a).prey });

  actions.reload(a);
  await until(() => views.get(a).report && views.get(a).report.connected && views.get(a).report.gains && views.get(a).report.gains.kills === 0, 15000);
  await emit(a, 'kill');
  const g2 = await until(() => (ses(a).kills >= 4 ? ses(a) : null), 5000);
  await sleep(1500);
  check('ganhos: recarregar a página não perde nem duplica', g2 && ses(a).kills === 4 && ses(a).gold === 1000, ses(a));

  // piso de ouro (Premium): pede mais pokébola do que o ouro acima do piso paga
  if (PREMIUM) {
    const keepCfg = JSON.parse(JSON.stringify(ctx.config.restock(a)));
    actions.restockSet(a, { ...keepCfg, goldFloor: 10000000, balls: { on: true, id: 4, keep: 5000, below: 4999 } });
    const fl = await until(() => told('piso de ouro').length, 8000);
    check('aviso: recompra parada no piso de ouro', fl, told('piso'));
    actions.restockSet(a, keepCfg);
  }

  // queda comum: recarrega sozinho e avisa
  const startedA = views.get(a).started;
  await emit(a, 'close', '&code=4000');
  const re = await until(() => views.get(a).started !== startedA && views.get(a).report && views.get(a).report.connected, 30000, 500);
  check('reconexão: conta que caiu é recarregada e volta', re && told('perdeu a conexão').length >= 1, told('conexão'));

  // 4001 (aberta em outro lugar): não recarrega, só avisa
  const startedB = views.get(b).started;
  await emit(b, 'close', '&code=4001');
  await sleep(14000);
  check('4001: não recarrega e avisa', views.get(b).started === startedB && told('foi desconectada').length === 1, { reloaded: views.get(b).started !== startedB, told: told('desconectada') });

  // tela de login: não recarrega, avisa
  const startedA2 = views.get(a).started;
  await emit(a, 'login');
  const lg = await until(() => told('tela de login').length, 8000);
  await sleep(10000);
  check('tela de login: avisa e não recarrega', lg && views.get(a).started === startedA2, { told: told('login'), reloaded: views.get(a).started !== startedA2 });

  // F5 na página do jogo recarrega só aquela conta
  // o foco real do Windows varia: tenta até 3 vezes, refocando a cada uma
  let f5 = false;
  for (let i = 0; i < 3 && !f5; i++) {
    views.get(b).view.webContents.focus();
    await sleep(300);
    views.get(b).view.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'F5' });
    views.get(b).view.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'F5' });
    f5 = await until(() => views.get(b).started !== startedB, 4000);
  }
  check('F5 recarrega a conta em foco', f5 && views.get(a).started === startedA2, { f5: !!f5, aReloaded: views.get(a).started !== startedA2, bConnected: !!(views.get(b).report && views.get(b).report.connected) });

  // em massa
  const m1 = actions.muteAll();
  const allMuted = ctx.config.data.accounts.every((x) => x.muted) && [...views.values()].every((v) => v.view.webContents.isAudioMuted());
  const m2 = actions.muteAll();
  check('silenciar todas e ligar de novo', m1 === true && allMuted && m2 === false && ctx.config.data.accounts.every((x) => !x.muted));
  actions.restockAll(false);
  const offAll = ctx.config.data.accounts.every((x) => !ctx.config.restock(x.id).on);
  actions.restockAll(true);
  check('recompra: desligar e ligar em todas', offAll && ctx.config.data.accounts.every((x) => ctx.config.restock(x.id).on));
  actions.restockAll(false);
  const before = [...views.values()].map((v) => v.started);
  actions.reloadAll();
  check('recarregar todas', [...views.values()].every((v, i) => v.started !== before[i]));
  await until(() => [a, b].every((id) => views.get(id).report && views.get(id).report.connected && Date.now() - views.get(id).lastReport < 2000), 20000);

  // desligar um tipo de aviso: registra, mas não mostra
  actions.setAlerts({ shinySeen: false });
  const n0 = notifyLog.length;
  await emit(b, 'shiny');
  await sleep(2500);
  check('aviso desligado não aparece', notifyLog.length === n0 && watch.report().recent.some((r) => r.kind === 'shinySeen' && r.account === 'Conta B'));
  actions.setAlerts({ shinySeen: true });

  // drop raro, gastos, Market
  await emit(b, 'drop');
  await emit(b, 'heal');
  const dr = await until(() => told('Drop raro em Conta B').length && ses(b).rare === 2 && ses(b).spent > 0, 6000);
  check('drop raro: conta e avisa (Boss Token ×2), ignora item comum', dr && /Boss Token ×2/.test(told('Drop raro')[0].body), { told: told('Drop raro'), s: ses(b) });
  check('gastos: poção 40 + revive 200 + 2 pokébolas do shiny 60', ses(b).spent === 300, ses(b));
  const rb = watch.report().accounts.find((x) => x.id === b).session;
  check('lucro líquido = ouro − gastos', rb.net === rb.gold - 300 && rb.netH !== undefined, rb);
  await emit(b, 'market');
  const mk = await until(() => told('Market').length, 4000);
  check('aviso de preço de favorito do Market', mk && /Dratini ✨: 1\.200 → 900 ouro/.test(told('Market')[0].body), told('Market'));
  check('drops raros do dia no relatório', JSON.stringify(watch.report().todayRare[b]) === '{"Boss Token":2}', watch.report().todayRare);

  // hunt parada (DECK_FAST: 5 "min" = 5 s) e estoque baixo (conta B sem recompra, 5 poções < 100)
  const idl = await until(() => told('Conta B: hunt parada').length, 12000);
  check('hunt parada: avisa depois de N min sem abate', idl && watch.brief(b).idle, told('hunt parada'));
  check('estoque baixo com a recompra desligada', told('Conta B: estoque baixo').length === 1 && /poções 5/.test(told('Conta B: estoque baixo')[0].body), told('estoque'));

  // Prey pelo selo
  const op = await actions.openPrey(a);
  check('selo do Prey abre o Prey no jogo', op === true && (await js(ctx, a, 'window.preyOpened')) === 1);

  actions.setLight(true);
  // modo leve: ampliar A deixa B fora da tela
  const lightOf = (id) => js(ctx, id, "!!document.querySelector('style') && [...document.querySelectorAll('style')].some((x) => x.textContent.includes('animation-play-state:paused'))");
  actions.focus(a);
  await ctx.ui().webContents.executeJavaScript('new Promise((r) => setTimeout(r, 600))');
  // espera o layout assentar: A visível (sem pausa) e B pausada
  const lb = await until(async () => (await lightOf(b)) && !(await lightOf(a)), 10000);
  const la = await lightOf(a);
  actions.focus(a);
  const back2 = await until(async () => !(await lightOf(b)), 10000);
  check('modo leve: conta fora da tela pausa, volta ao aparecer', lb && !la && back2, { b: lb, a: la, back: back2 });

  // versão nova (releases do jogo falso)
  const up = await actions.checkUpdate();
  const ready = await until(() => ctx.state().update.ready, 20000);
  check('aviso de versão nova', up && up.version === '9.9.9' && ready && told('Versão nova').length === 1 && ctx.state().update.version === '9.9.9', { up, state: ctx.state().update });
  const ui = (code) => ctx.ui().webContents.executeJavaScript(code);
  const label = await until(() => ui("(() => { const b = document.querySelector('#update'); return !b.hidden && b.textContent.includes('Reiniciar para atualizar') && b.textContent; })()"), 5000);
  check('atualização baixada: botão de reiniciar', ready && label, label);
  // download que falha volta a oferecer o link (sem servidor de verdade: atualizador de mentira)
  const broken = Object.assign(new (require('events'))(), { checkForUpdates: () => Promise.reject(new Error('sem latest.yml')) });
  const upd = require('./updater').create({ autoUpdater: broken, onChange: () => {} });
  await upd.download();
  check('atualização com erro fica no link', upd.status() && upd.status().failed, upd.status());

  // primeiro acesso: nova conta pergunta como entra; Google leva ao passo a passo
  const idsBefore = ctx.state().accounts.map((x) => x.id);
  await ui("document.querySelector('#add').click()");
  const asked = await until(() => ui("!document.querySelector('#overlay').hidden && !!document.querySelector('#accessGoogle') && !!document.querySelector('#accessDirect')"), 5000);
  await ui("document.querySelector('#accessGoogle') && document.querySelector('#accessGoogle').click()");
  const steps = await until(() => ui("document.querySelectorAll('#panelBody ol li').length"), 5000);
  check('primeiro acesso: pergunta o login e mostra o passo a passo do Google', asked && steps === 4, { asked, steps });
  await ui("document.querySelector('#panelClose').click()");
  for (const x of ctx.state().accounts.filter((y) => !idsBefore.includes(y.id))) { actions.remove(x.id); await actions.forget(x.id); }

  // CSV (sem a janela de salvar)
  const csvFile = require('path').join(ctx.app.getPath('userData'), 'teste.csv');
  ctx.dialog.showSaveDialog = async () => ({ canceled: false, filePath: csvFile });
  const saved = await actions.exportCsv();
  const csv = require('fs').readFileSync(csvFile, 'utf8');
  check('exportar CSV', saved === csvFile && csv.startsWith('﻿"Dia";"Conta"') && csv.includes('Boss Token x2') && csv.split('\r\n').length >= 3, csv.slice(0, 300));

  watch.flush();
  const hist = JSON.parse(require('fs').readFileSync(require('path').join(ctx.app.getPath('userData'), 'history.json'), 'utf8'));
  const day = Object.keys(hist.days)[0];
  check('histórico diário gravado no PC', day && hist.days[day][a] && hist.days[day][a].kills === 4, day && hist.days[day][a]);

  const origin = new URL(ctx.GAME_URL).origin;
  check('webhook: recusa endereço que não é do Discord', !!actions.setWebhook('https://example.com/x').error);
  actions.setWebhook(`${origin}/webhook`);
  const sent = await actions.testWebhook();
  const hooks = await (await fetch(`${origin}/webhook`)).json();
  check('webhook: o aviso chega ao servidor, sem menções', sent === true && hooks.length === 1 && hooks[0].allowed_mentions.parse.length === 0, { sent, hooks });
  actions.setWebhook('');

  const file = require('path').join(require('electron').app.getPath('userData'), 'teste.pdbackup');
  ctx.dialog.showSaveDialog = async () => ({ filePath: file });
  ctx.dialog.showOpenDialog = async () => ({ filePaths: [file] });
  await js(ctx, a, "localStorage.setItem('sessao', JSON.stringify({ nick: 'copia', token: 'tok-backup-12345' })); true");
  const savedBackup = await actions.backupSave('senha-de-teste');
  check('backup: salva sem texto puro', savedBackup && savedBackup.ok && !require('fs').readFileSync(file, 'utf8').includes('tok-backup'), savedBackup);
  await js(ctx, a, "localStorage.removeItem('sessao'); true");
  const wrongPass = await actions.backupRestore('outra-senha');
  await until(() => views.get(a).report && views.get(a).report.connected, 15000);
  const online = await actions.backupRestore('senha-de-teste');
  check('backup: conta conectada mantém o login atual', online && online.ok && online.kept.length > 0 && !(await js(ctx, a, "localStorage.getItem('sessao')")), online);
  views.get(a).report = null; // como uma conta fora do ar
  const restored = await actions.backupRestore('senha-de-teste');
  const token = await until(() => js(ctx, a, "(JSON.parse(localStorage.getItem('sessao') || '{}')).token || null"), 15000);
  check('backup: senha errada recusa, certa devolve o login do jogo', !!(wrongPass && wrongPass.error) && restored && restored.ok && token === 'tok-backup-12345', { wrongPass, restored });
  await until(() => views.get(a).report && views.get(a).report.connected, 15000);
}

async function real(ctx, check) {
  const id = ctx.actions.add('Real');
  const rep = await until(() => { const v = ctx.views.get(id); return v && v.report && (v.report.login || v.report.connected) ? v.report : null; }, 40000, 500);
  const v = ctx.views.get(id);
  const page = await v.view.webContents.executeJavaScript(`({ title: document.title, url: location.href, hasGame: !!window.__deckGame,
    portal: !!document.querySelector('#portal'), login: !!document.querySelector('#login'), ua: navigator.userAgent })`).catch((e) => ({ error: String(e) }));
  check('pokeidle.io carregou com o script do deck', page.hasGame, page);
  const ui = await v.view.webContents.executeJavaScript(`(() => {
    const vis = (e) => !!(e.offsetWidth || e.offsetHeight);
    const t = (e) => (e.innerText || e.value || e.getAttribute('aria-label') || '').trim().replace(/\s+/g, ' ').slice(0, 60);
    return {
      buttons: [...document.querySelectorAll('#portal button, #login button, #portal a, #login a')].filter(vis).map((e) => t(e) + (e.href ? ' → ' + e.href : '')).slice(0, 30),
      inputs: [...document.querySelectorAll('#portal input, #login input')].filter(vis).map((e) => e.type + ':' + (e.name || e.id || e.placeholder)),
      oauth: [...document.querySelectorAll('a[href], [onclick]')].map((e) => e.href || '').filter((h) => /google|discord|twitch|kick|oauth/i.test(h)).slice(0, 10),
    };
  })()`).catch((e) => ({ error: String(e) }));
  check('tela de login: o que ela oferece', true, ui);
  check('relatório chegou (tela de login ou conectado)', !!rep, rep && { login: rep.login, connected: rep.connected, url: rep.url });
}

async function player(ctx, check, site) {
  let channel;
  if (site === 'twitch') {
    const r = await net.fetch('https://gql.twitch.tv/gql', { method: 'POST', headers: { 'Client-Id': 'kimne78kx3ncx6brgo4mv6wki5h1ko', 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'query{streams(first:5){edges{node{broadcaster{login}}}}}' }) });
    channel = (await r.json()).data.streams.edges[0].node.broadcaster.login;
  } else {
    const r = await net.fetch('https://web.kick.com/api/v1/livestreams?limit=3&sort=viewer_count_desc');
    channel = (await r.json()).data.livestreams[0].channel.slug;
  }
  check('achou um canal no ar', !!channel, channel);
  const id = ctx.config.newAccount('Player').id;
  ctx.config.data.accounts.find((x) => x.id === id).enabled = false;
  const w = ctx.lives._debug.openPlayer(id, site, channel, false);
  const samples = [];
  for (let i = 0; i < 8; i++) {
    await sleep(6000);
    samples.push(await w.webContents.executeJavaScript(`(() => { const v = document.querySelector('video'); return v ? [v.paused, v.muted, v.readyState, Math.round(v.currentTime)].join(' ') : 'sem vídeo'; })()`).catch((e) => String(e)));
  }
  const times = samples.map((s) => Number(String(s).split(' ')[3])).filter(Number.isFinite);
  check(`player escondido (${site}) toca e o tempo anda`, times.length >= 4 && times[times.length - 1] > times[0] + 15, samples);
  check('player mudo', samples.some((s) => String(s).split(' ')[1] === 'true'), samples.slice(-1));
  w.destroy();
}

// Janela escondida (bandeja) por 2,5 min: os relatórios seguem chegando a cada ~1 s e nada é recarregado.
async function hidden(ctx, check) {
  const ids = ['A', 'B'].map((n) => ctx.actions.add(n));
  await until(() => ids.every((id) => ctx.views.get(id) && ctx.views.get(id).report && ctx.views.get(id).report.connected), 20000);
  const started = ids.map((id) => ctx.views.get(id).started);
  ctx.win().hide();
  let worst = 0;
  const last = ids.map((id) => ctx.views.get(id).lastReport);
  const end = Date.now() + 150000;
  while (Date.now() < end) {
    await sleep(200);
    ids.forEach((id, i) => {
      const v = ctx.views.get(id);
      if (v.lastReport !== last[i]) { worst = Math.max(worst, v.lastReport - last[i]); last[i] = v.lastReport; }
      worst = Math.max(worst, Date.now() - last[i]);
    });
  }
  check('escondida: maior intervalo entre relatórios abaixo de 3 s', worst < 3000, worst);
  check('escondida: nada recarregado', ids.every((id, i) => ctx.views.get(id).started === started[i]));
  check('escondida: contas seguem conectadas', ids.every((id) => ctx.views.get(id).report.connected));
}

// Prints da interface (barra + cabeçalhos, a 1ª conta e os painéis) em DECK_SHOTS.
async function shots(ctx, check) {
  const fs = require('fs');
  const path = require('path');
  const dir = process.env.DECK_SHOTS;
  const ids = ['Principal', 'Alt 1', 'Alt 2'].map((n) => ctx.actions.add(n));
  ctx.actions.restockSet(ids[0], { on: true, goldFloor: 1000, potions: { on: true, id: 0, keep: 500, below: 100 }, revives: { on: false }, balls: { on: true, id: 4, keep: 1000, below: 200 } });
  ctx.actions.setEcho(true);
  await until(() => ids.every((id) => ctx.views.get(id) && ctx.views.get(id).report && ctx.views.get(id).report.connected), 20000);
  for (const id of ids.slice(0, 2)) {
    const who = Number(String(ctx.views.get(id).report.nick).replace('treinador', ''));
    for (const k of ['kill', 'kill', 'shiny', 'caught', 'drop', 'heal']) await net.fetch(`${process.env.DECK_FAKE}/emit?who=${who}&k=${k}`);
  }
  await sleep(65000);
  const w = ctx.win();
  w.setAlwaysOnTop(true);
  w.show();
  w.focus();
  await sleep(1000);
  const ui = ctx.ui().webContents;
  const save = async (wc, name) => fs.writeFileSync(path.join(dir, name), (await wc.capturePage()).toPNG());
  await save(ui, 'ui-grid.png');
  await save(ctx.views.get(ids[0]).view.webContents, 'conta-1.png');
  for (const [btn, name] of [['#openRestock', 'painel-recompra.png'], ['#openLives', 'painel-lives.png'], ['#openCentral', 'painel-central.png'], ['#openGains', 'painel-ganhos.png'], ['#openAlerts', 'painel-avisos.png']]) {
    await ui.executeJavaScript(`document.querySelector('${btn}').click()`);
    await sleep(1500);
    await save(ui, name);
    // recorte só do painel (para o site)
    const pr = await ui.executeJavaScript("(() => { const r = document.querySelector('#panel').getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) }; })()");
    fs.writeFileSync(path.join(dir, 'recorte-' + name), (await ui.capturePage(pr)).toPNG());
    process.stdout.write(JSON.stringify({ name: 'texto ' + name, ok: true, detail: await ui.executeJavaScript("document.querySelector('#panelBody').innerText.slice(0, 300)") }) + '\n');
    await ui.executeJavaScript(`document.querySelector('#panelClose').click()`);
    await sleep(400);
  }
  check('prints salvos', fs.readdirSync(dir).length >= 5, fs.readdirSync(dir));
}

module.exports = { run };
