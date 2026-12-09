// Bônus das lives no jogo (+% por um tempo). O jogo manda, por site, até quando cada um vale; resgatar de
// novo soma horas.
const TYPES = [['xp', 'XP'], ['captura', 'CAP'], ['shiny', 'SHINY']];
const SITE = { twitch: 'Twitch', kick: 'Kick' };
const ENDING = 30 * 60 * 1000; // "acabando": falta menos que isto
const REWARD_TYPE = { xp: 'xp', capture: 'captura', shiny: 'shiny' }; // nome do deck → nome do jogo

function leftText(ms) {
  const min = Math.max(1, Math.round(ms / 60000));
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h${min % 60 ? ` ${String(min % 60).padStart(2, '0')}` : ''}`;
}

// Para o cabeçalho: um item por tipo ativo, com o tempo do que dura mais. null = nada ativo.
function summary(bonus, now) {
  const out = [];
  for (const [type, label] of TYPES) {
    const sites = Object.keys(SITE)
      .map((site) => ({ site, left: Number(bonus && bonus[site] && bonus[site][type]) - now }))
      .filter((s) => s.left > 0);
    if (sites.length) out.push({ label, left: leftText(Math.max(...sites.map((s) => s.left))), detail: sites.map((s) => `${SITE[s.site]} ${label}: acaba em ${leftText(s.left)}`) });
  }
  return out.length ? out : null;
}

// Modo "só quando estiver acabando": 'yes', 'no' ou 'unknown' (o jogo não informou).
function ending(bonus, site, reward, now) {
  const b = bonus && bonus[site];
  if (!b) return 'unknown';
  return (Number(b[REWARD_TYPE[reward]]) || 0) - now < ENDING ? 'yes' : 'no';
}

module.exports = { summary, ending, leftText, REWARD_TYPE };
