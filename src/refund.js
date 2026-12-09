// Os pontos de um resgate voltaram? (O jogo devolve quando não consegue entregar o bônus.) Só conta um
// salto do preço inteiro do pacote entre duas leituras seguidas: assistir e pegar baú rende pouco entre
// elas. Como raid e presença também dão saltos, o canal só pausa na segunda devolução seguida.
const WINDOW = 30 * 60 * 1000; // até quando um resgate ainda pode voltar
const READ_GAP = 5 * 60 * 1000; // leituras mais distantes que isto não são comparadas
const KEPT = 10 * 60 * 1000; // resgate que durou isto sem voltar zera a contagem
const WAIT = 30 * 60 * 1000;

// ps: estado do canal. Devolve o saldo a partir do qual o último resgate voltou, ou null.
function limit(ps, now) {
  if (!ps.cost || ps.refunded || now - ps.redeemedAt >= WINDOW || now - ps.lastAt >= READ_GAP) return null;
  return ps.last + ps.cost;
}

// r: { read: saldo ao chegar, points: saldo com o baú, redeemed, spent }. Devolve 'refunded', 'paused' ou null.
function observe(ps, r, now) {
  if (!r || r.points == null) return null;
  const lim = limit(ps, now);
  let out = null;
  if (lim != null && r.read >= lim) {
    ps.refunded = true;
    ps.refunds = (ps.refunds || 0) + 1;
    out = ps.refunds >= 2 ? 'paused' : 'refunded';
    if (out === 'paused') ps.pausedUntil = now + WAIT;
  }
  if (r.redeemed) {
    if (!ps.refunded && now - ps.redeemedAt >= KEPT) ps.refunds = 0;
    Object.assign(ps, { redeemedAt: now, cost: r.spent, refunded: false });
  }
  ps.last = r.points - (r.redeemed ? r.spent : 0);
  ps.lastAt = now;
  return out;
}

module.exports = { limit, observe };
