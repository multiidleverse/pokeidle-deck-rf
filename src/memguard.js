// Guarda de memória: reabre os players de live quando o deck passa do limite. O uso normal com 4 contas e 8 players
// já fica perto de 5 GB, então o limite é bem acima disso e há um intervalo mínimo entre uma reabertura e outra
// (sem ele, um uso alto que a reabertura não resolve faria os players reabrirem a cada minuto).
const LIMIT_MB = 7168;
const COOLDOWN = 30 * 60 * 1000;
const PATIENCE = 3; // leituras seguidas acima do limite antes de agir: um pico rápido não conta

function create({ memoryMB, recycle, warn, limit = LIMIT_MB, cooldown = COOLDOWN, now = () => Date.now() }) {
  let high = 0;
  let last = -Infinity;
  return function check() {
    const mb = memoryMB();
    if (mb < limit) { high = 0; return; }
    if (++high < PATIENCE || now() - last < cooldown) return;
    last = now();
    high = 0;
    warn(mb, recycle());
  };
}

module.exports = { create, LIMIT_MB };
