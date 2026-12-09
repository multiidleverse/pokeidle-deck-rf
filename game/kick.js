// Pontos do canal na Kick, rodando dentro de um player da Kick da conta.
// op: 'tick' (saldo e resgate automático), 'read' (saldo e pacotes), 'redeem' (resgata um pacote).
(async (a) => {
  const head = { Accept: 'application/json', 'x-app-platform': 'web', Authorization: 'Bearer ' + a.token };
  const ch = 'https://kick.com/api/v2/channels/' + encodeURIComponent(a.channel);
  async function get(url) {
    try {
      const r = await fetch(url, { cache: 'no-cache', credentials: 'include', headers: head });
      return { status: r.status, json: r.ok ? await r.json().catch(() => null) : null };
    } catch (e) {
      return { status: 0, json: null, fail: (e && e.message) || String(e) };
    }
  }
  function txid() {
    const abc = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
    let t = Date.now();
    let id = '';
    for (let i = 0; i < 10; i++) { id = abc[t % 32] + id; t = Math.floor(t / 32); }
    for (let i = 0; i < 16; i++) id += abc[Math.floor(Math.random() * 32)];
    return id;
  }
  async function redeem(rewardId) {
    const r = await fetch(ch + '/rewards/' + encodeURIComponent(rewardId) + '/redeem', { method: 'POST', cache: 'no-cache', credentials: 'include',
      headers: Object.assign({ 'Content-Type': 'application/json' }, head), body: JSON.stringify({ transaction_id: txid(), message: '' }) });
    if (r.ok) return { redeemed: true };
    const j = await r.json().catch(() => null);
    return { error: r.status + (j && typeof j.message === 'string' ? ' ' + j.message.slice(0, 80) : '') };
  }
  try {
    if (a.op === 'redeem') return await redeem(a.reward.id);
    const [pts, rws] = await Promise.all([get(ch + '/points'), get(ch + '/rewards')]);
    if (rws.fail) return { error: 'sem resposta da Kick: ' + rws.fail };
    if (rws.status === 404) return { error: 'canal não encontrado' };
    const points = pts.json && pts.json.data && typeof pts.json.data.points === 'number' ? pts.json.data.points : null;
    if (points == null && pts.status === 401) return { error: 'não entrou na Kick nesta conta' };
    const rewards = ((rws.json && rws.json.data) || [])
      .filter((r) => r.is_enabled && /pokeidle/i.test((r.title || '') + ' ' + (r.description || '')))
      .map((r) => ({ id: String(r.id), title: r.title || '', cost: r.cost, blocked: r.is_paused ? 'pausado no canal' : null }))
      .sort((x, y) => x.cost - y.cost);
    const out = { channelId: a.channel, read: points, points, rewards: a.words.map((w) => rewards.filter((r) => new RegExp(w, 'i').test(r.title))) };
    if (a.op === 'read' || a.spendKind == null || points == null || (a.refund != null && points >= a.refund)) return out;
    const open = (out.rewards[a.spendKind] || []).filter((r) => !r.blocked && r.cost <= points);
    const pick = a.pack === 'min' ? open[0] : open[open.length - 1];
    if (!pick) return out;
    const r = await redeem(pick.id);
    return Object.assign(out, r.redeemed ? { redeemed: pick.title, spent: pick.cost } : { redeemError: r.error });
  } catch (e) {
    return { error: 'sem resposta da Kick: ' + ((e && e.message) || e) };
  }
})
