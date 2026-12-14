// Guarda de memória: reabre os players de live quando o deck cresce demais (a causa dos travamentos de horas).
// Mede memória PRIVADA (não o workingSet, que inclui páginas compartilhadas entre os processos do Chromium).
// Três gatilhos, todos exigindo PATIENCE leituras seguidas (um pico rápido não conta):
//   teto    : memória do deck >= CEILING_MB (configurável por DECK_MEM_MB);
//   cresceu : memória >= linha de base + GROWTH_MB (a base é medida SETTLE depois da abertura e de cada reabertura,
//             então o uso normal de 4 contas + 8 players não dispara nada, só o vazamento);
//   sistema : RAM livre < LOW_FREE_MB e o deck cresceu >= LOW_GROWTH_MB sobre a base (ou, sem base ainda, passa de NO_BASE_MB).
// Depois de agir, nada mais acontece por COOLDOWN (nunca entra em laço, mesmo que a reabertura não resolva).
const CEILING_MB = 6144;
const GROWTH_MB = 2048;
const LOW_FREE_MB = 1024;
const LOW_GROWTH_MB = 1024;
const NO_BASE_MB = 3072;
const COOLDOWN = 30 * 60 * 1000;
const SETTLE = 10 * 60 * 1000;
const PATIENCE = 3;

// Lógica pura: devolve o motivo (string) ou null.
function verdict({ mb, free, base, ceiling = CEILING_MB, growth = GROWTH_MB }) {
  if (mb >= ceiling) return 'teto';
  if (base != null && mb >= base + growth) return 'cresceu';
  if (free != null && free < LOW_FREE_MB && mb >= (base != null ? base + LOW_GROWTH_MB : NO_BASE_MB)) return 'sistema';
  return null;
}

function create({ memoryMB, freeMB = () => null, recycle, warn, limit, cooldown = COOLDOWN, settle = SETTLE,
  patience = PATIENCE, growth = GROWTH_MB, now = () => Date.now() }) {
  const ceiling = limit || CEILING_MB;
  let high = 0;
  let last = -Infinity;
  let base = null;
  let baseAt = now() + settle; // a base só vale depois do deck assentar
  let reading = 0;
  const events = [];
  function check() {
    const mb = memoryMB();
    reading = mb;
    if (!mb) return; // leitura falhou
    if (base == null && now() >= baseAt) base = mb;
    const reason = verdict({ mb, free: freeMB(), base, ceiling, growth });
    if (!reason) { high = 0; return; }
    if (++high < patience || now() - last < cooldown) return;
    last = now();
    high = 0;
    const n = recycle();
    events.push({ at: new Date(last).toISOString(), reason, mb, base, free: freeMB(), recycled: n });
    if (events.length > 20) events.shift();
    base = null; // remede depois de reabrir
    baseAt = now() + settle;
    warn(mb, n, reason);
  }
  check.info = () => ({ ceiling, growth, base, reading, events });
  return check;
}

module.exports = { create, verdict, CEILING_MB, GROWTH_MB, COOLDOWN };