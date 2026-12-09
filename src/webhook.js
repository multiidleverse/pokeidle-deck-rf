// Avisos no celular pelo Discord: o usuário cria um webhook num canal dele e cola o endereço no deck.
// O endereço vale como senha: não vai para o diagnóstico, o registro nem as mensagens de erro.
const DISCORD = /^https:\/\/(?:ptb\.|canary\.)?discord(?:app)?\.com\/api\/webhooks\/\d{5,30}\/[\w-]{20,200}$/;

// `test`: endereço do servidor falso do autoteste.
const valid = (url, test) => DISCORD.test(url) || (!!test && String(url).startsWith(test));

const payload = (title, body) => ({ username: 'PokeIdle Deck', content: `**${title}**\n${body || ''}`.slice(0, 1900), allowed_mentions: { parse: [] } });

// Devolve true ou o motivo da falha.
async function send(fetch, url, title, body, wait = (ms) => new Promise((r) => setTimeout(r, ms))) {
  try {
    const post = () => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload(title, body)) });
    let r = await post();
    if (r.status === 429) { // rajada de avisos: espera o que o Discord pedir e tenta mais uma vez
      await wait(Math.min(10, Number(r.headers?.get('retry-after')) || 2) * 1000);
      r = await post();
    }
    if (r.ok) return true;
    return r.status === 404 || r.status === 401 ? 'o Discord não reconhece mais esse webhook' : `o Discord respondeu ${r.status}`;
  } catch {
    return 'sem contato com o Discord';
  }
}

module.exports = { valid, payload, send };
