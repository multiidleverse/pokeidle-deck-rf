// Um PokeIdle de mentira: página com socket, catálogo de itens e Market que responde ao `shop.buy`.
// Serve para o autoteste provar a recompra, o relatório, o eco e a lista de streamers sem conta real.
import { createHash, randomBytes } from 'node:crypto';
import http from 'node:http';
import { WebSocketServer } from 'ws';

const setup = randomBytes(200 * 1024); // muda a cada rodada, para o download não vir do cache

const ITEMS = { items: [
  { id: 202, name: 'Ultra Potion', category: 'heal', npcPrice: 40, healAmount: 400 },
  { id: 204, name: 'Ultimate Potion', category: 'heal', npcPrice: 150, healAmount: 3000 },
  { id: 300, name: 'Revive', category: 'revive', npcPrice: 200 },
  { id: 500, name: 'Bag of Pollen', category: 'loot', npcPrice: 40 },
] };

const PAGE = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>fake</title>
<script>
  // Como o jogo: o socket nasce logo no começo, antes de qualquer outra coisa.
  window.count = 0;
  const ws = new WebSocket('ws://' + location.host + '/ws');
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.t === 'welcome') document.title = 'ok ' + m.estado.nick;
    // Como o jogo quando a sessão sai: mostra a tela de login.
    if (m.t === 'fake.login') for (const s of ['#portal', '#login']) document.querySelector(s).classList.remove('hidden');
  };
</script>
<style>
  .spin { animation: spin 1s linear infinite; }
  @media (prefers-reduced-motion: reduce) { .spin { animation: none; } }
  @keyframes spin { to { transform: rotate(360deg); } }
  button { font-size: 20px; padding: 20px; }
</style></head><body>
<div id="portal" class="hidden"><div id="login" class="hidden"></div></div>
<div id="app">
  <button id="btn-count" onclick="window.count++">Contar</button>
  <button id="btn-config" onclick="abrirConfig()">Config</button>
  <button id="cena-prey" class="hidden" onclick="window.preyOpened = (window.preyOpened || 0) + 1">Prey</button>
  <div id="modal" class="hidden"><button id="modal-fechar" onclick="fecharModal()">×</button><div id="modal-corpo"></div></div>
  <script>
    // Como o jogo: as Configurações são montadas um pouco depois do clique, na aba Áudio.
    function fecharModal() { document.querySelector('#modal').classList.add('hidden'); document.querySelector('#modal-corpo').innerHTML = ''; }
    function abrirConfig() {
      document.querySelector('#modal').classList.remove('hidden');
      setTimeout(() => {
        document.querySelector('#modal-corpo').innerHTML = '<section>Áudio</section><section hidden><button id="cfg-ultra" aria-checked="false">ULTRA</button></section>';
        document.querySelector('#cfg-ultra').onclick = () => { document.documentElement.classList.add('modo-ultra'); localStorage.setItem('cfg-ultra', '1'); fecharModal(); };
      }, 400);
    }
  </script>
  <div class="spin">◎</div>
</div></body></html>`;

export function start(port = 0) {
  const buys = [];
  const selects = [];
  const hooks = [];
  const server = http.createServer((req, res) => {
    if (req.url.startsWith('/app')) { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(PAGE); return; }
    if (req.url.startsWith('/hunt-analyser.mjs')) {
      res.writeHead(200, { 'Content-Type': 'text/javascript' });
      res.end('export function analisarHunt(h, ctx) { return { xpPokemonH: h.nivel * 1000, xpTreinadorH: h.nivel * 1000, goldH: h.nivel * 100, killsH: 1000 }; }');
      return;
    }
    if (req.url.startsWith('/assets/creatures.json')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ creatures: [{ pokeId: 1, name: 'Oddish', type1: 'GRASS', type2: 'POISON' }, { pokeId: 2, name: 'Zubat', type1: 'POISON', type2: 'FLYING' }, { pokeId: 3, name: 'Onix', type1: 'ROCK', type2: 'GROUND' }] }));
      return;
    }
    if (req.url.startsWith('/assets/items.json')) { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(ITEMS)); return; }
    if (req.url.startsWith('/emit')) { const ok = emit(new URL(req.url, 'http://x').searchParams); res.writeHead(ok ? 200 : 404); res.end(String(ok)); return; }
    // feed da atualização automática: um "instalador" falso com o sha512 certo (o autoteste não instala)
    if (req.url.startsWith('/feed/')) {
      const exe = 'PokeIdle-Deck-RF-Setup-9.9.9.exe';
      if (req.url.startsWith('/feed/latest.yml')) {
        const sha = createHash('sha512').update(setup).digest('base64');
        res.writeHead(200, { 'Content-Type': 'text/yaml' });
        res.end(`version: 9.9.9
files:
  - url: ${exe}
    sha512: ${sha}
    size: ${setup.length}
path: ${exe}
sha512: ${sha}
releaseDate: '2026-12-08T00:00:00.000Z'
`);
        return;
      }
      if (req.url.startsWith(`/feed/${exe}`) && !req.url.includes('.blockmap')) { res.writeHead(200, { 'Content-Length': setup.length }); res.end(setup); return; }
      res.writeHead(404); res.end(); return;
    }
    if (req.url.startsWith('/releases')) { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ tag_name: 'v9.9.9', html_url: 'https://example.invalid/v9.9.9' })); return; }
    if (req.url.startsWith('/webhook')) {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', () => { if (req.method === 'POST') hooks.push(JSON.parse(body)); res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(hooks)); });
      return;
    }
    if (req.url.startsWith('/buys')) { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(buys)); return; }
    res.writeHead(404); res.end();
  });
  const wss = new WebSocketServer({ server, path: '/ws' });
  const clients = new Map(); // who → ws
  // /emit?who=N&k=kill|shiny|caught|close|login[&code=4001]: o servidor falso manda eventos para uma conexão.
  const emit = (q) => {
    const ws = clients.get(Number(q.get('who')));
    if (!ws || ws.readyState !== 1) return false;
    const battle = (ev) => ws.send(JSON.stringify({ t: 'batalha', ev }));
    switch (q.get('k')) {
      case 'kill': battle([{ k: 'ataque', por: 'jogador' }, { k: 'morte', quem: 'selvagem', nome: 'Rattata', xpTreinador: 100, xpPokemon: 50, ouro: 250 }]); break;
      case 'shiny': battle([{ k: 'bola', shiny: true, sucesso: false, ballId: 4 }]); battle([{ k: 'bola', shiny: true, sucesso: true, ballId: 4 }]); break;
      case 'drop': battle([{ k: 'morte', quem: 'selvagem', xpTreinador: 10, ouro: 5, drops: [{ itemId: 70000, nome: 'Boss Token', qtd: 2 }, { itemId: 1, nome: 'Lixo', qtd: 1 }] }]); break;
      case 'loot': battle([{ k: 'morte', quem: 'selvagem', xpTreinador: 100, ouro: 250, drops: [{ itemId: 500, nome: 'Bag of Pollen', qtd: 3 }] }]); break;
      case 'heal': battle([{ k: 'cura', itemId: 202 }, { k: 'revive', itemId: 300 }]); break;
      case 'market': ws.send(JSON.stringify({ t: 'mercado.favPreco', avisos: [{ anuncio: { ficha: { nome: 'Dratini', shiny: true }, preco: 900, moeda: 'ouro' }, de: { preco: 1200, moeda: 'ouro' } }] })); break;
      case 'caught': battle([{ k: 'capturado', pokemon: { nome: 'Pikachu', shiny: true, level: 12 } }]); break;
      case 'close': ws.close(Number(q.get('code')) || 4000); break;
      case 'login': ws.send(JSON.stringify({ t: 'fake.login' })); ws.close(1000); break;
      default: return false;
    }
    return true;
  };
  let seq = 0;
  wss.on('connection', (ws) => {
    const who = ++seq;
    clients.set(who, ws);
    // Prey: 2 cartelas liberadas, a 1ª já rolada hoje (o dia vira às 18 h de Brasília).
    const dia = new Date(Date.now() + 3 * 3600000).toISOString().slice(0, 10);
    const st = { gold: 100000, balls: { 4: 50 }, items: { 202: 5 }, automation: { potionIds: [], hpLimiar: 0.3, preyCartela2: 1,
      prey: { dia, cartelas: [{ lista: [1, 2], pk: 1, bonus: 'dano', est: 2, n: [1, 1, 1] }, null] } } };
    ws.send(JSON.stringify({
      t: 'welcome',
      catalogoBolas: [{ id: 4, nome: 'Ultra Ball', priceGold: 30, compravel: true }, { id: 9, nome: 'Master Ball', priceGold: 0, compravel: false }],
      itensNossos: [],
      tabelaTipos: {}, tiposBoost: [],
      hunts: [{ slug: 'floresta', nome: 'Floresta', nivel: 10, especies: [{ pokeId: 1, pontos: 8 }] }, { slug: 'caverna', nome: 'Caverna', nivel: 20, especies: [{ pokeId: 2, pontos: 8 }] }, { slug: 'montanha', nome: 'Montanha', nivel: 30, especies: [{ pokeId: 3, pontos: 8 }] }],
      estado: { ...st, activeId: 1, nick: `treinador${who}`, huntSlug: 'floresta', level: 25, pokemons: [{ id: 1, maxHp: 1000, nome: 'Charizard', level: 50 }],
        twitch: { vinculado: true, bonus: { xp: Date.now() + 2 * 3600000 }, oficiais: [{ login: 'CanalA', nome: 'Canal A', aoVivo: true, ativo: true, espectadores: 10 }, { login: 'canalb', nome: 'Canal B', aoVivo: false, ativo: true }] },
        kick: { vinculado: false, oficiais: [{ slug: 'kicka', nome: 'Kick A', aoVivo: true, ativo: false }] } },
    }));
    // O jogo manda batalha o tempo todo; o deck tem que ignorar.
    const noise = setInterval(() => ws.readyState === 1 && ws.send(JSON.stringify({ t: 'batalha', ev: [{ k: 'dano', v: 3 }] })), 200);
    ws.on('close', () => clearInterval(noise));
    ws.on('message', (raw) => {
      const m = JSON.parse(String(raw));
      if (m.t === 'auto.set') { st.automation = { ...m }; delete st.automation.t; ws.send(JSON.stringify({ t: 'estado', estado: { automation: st.automation } })); return; }
      if (m.t === 'hunt.select') { selects.push({ who, slug: m.slug }); if (m.slug === 'caverna') { st.huntSlug = 'caverna'; ws.send(JSON.stringify({ t: 'estado', estado: { huntSlug: 'caverna' } })); } return; }
      if (m.t !== 'shop.buy') return;
      const price = m.kind === 'ball' ? 30 : (ITEMS.items.find((i) => i.id === m.id) || {}).npcPrice;
      const cost = price * m.qty;
      buys.push({ who, ...m });
      if (cost > st.gold) { ws.send(JSON.stringify({ t: 'erro', msg: 'ouro insuficiente' })); return; }
      st.gold -= cost;
      if (m.kind === 'ball') st.balls = { ...st.balls, [m.id]: (st.balls[m.id] || 0) + m.qty };
      else st.items = { ...st.items, [m.id]: (st.items[m.id] || 0) + m.qty };
      ws.send(JSON.stringify({ t: 'batalha', ev: [{ k: 'compra', qtd: m.qty, gasto: cost }] }));
      ws.send(JSON.stringify({ t: 'estado', estado: { gold: st.gold, balls: st.balls, items: st.items } }));
    });
  });
  return new Promise((res) => server.listen(port, '127.0.0.1', () => res({ server, port: server.address().port, buys, selects })));
}
