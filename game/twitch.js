// Pontos do canal na Twitch, rodando dentro de um player da Twitch da conta (o fetch da página leva a
// checagem anti-robô do próprio site). op: 'tick' (saldo, baú, resgate automático), 'read' (saldo e
// pacotes dos bônus do PokeIdle), 'redeem' (resgata um pacote).
(async (a) => {
  const base = { 'Client-Id': a.clientId, Authorization: 'OAuth ' + a.token, 'Content-Type': 'text/plain;charset=UTF-8' };
  if (a.device) base['X-Device-Id'] = a.device;
  let integrity = null;
  async function gql(query, variables) {
    for (let i = 0; i < 2; i++) {
      const headers = integrity ? Object.assign({ 'Client-Integrity': integrity }, base) : base;
      const r = await fetch('https://gql.twitch.tv/gql', { method: 'POST', cache: 'no-cache', headers, body: JSON.stringify({ query, variables }) });
      if (!r.ok) return { failed: 'erro ' + r.status };
      const j = await r.json();
      const challenged = !!(j.extensions && j.extensions.challenge) || (j.errors || []).some((e) => e && e.extensions && e.extensions.code === 'IntegrityCheckFailed');
      if (!challenged) return j;
      if (integrity) return { failed: 'checagem anti-robô da Twitch' };
      const t = await fetch('https://gql.twitch.tv/integrity', { method: 'POST', cache: 'no-cache', headers: base });
      const tj = t.ok ? await t.json() : null;
      if (!tj || !tj.token) return { failed: 'checagem anti-robô da Twitch (' + t.status + ')' };
      integrity = tj.token;
    }
    return { failed: 'sem resposta' };
  }
  const why = (j, p) => (j && j.failed) || (p && p.error && p.error.code) || (j && j.errors && j.errors[0] && j.errors[0].message) || 'sem resposta';
  const isPokeidle = (r) => /pokeidle/i.test((r.title || '') + ' ' + (r.prompt || ''));
  const txid = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
  const blocked = (r) => (r.isPaused ? 'pausado no canal' : r.isInStock === false ? 'esgotado no canal' : r.cooldownExpiresAt ? 'em espera no canal' : null);

  async function redeem(channelId, r) {
    const res = await gql('mutation($i:RedeemCommunityPointsCustomRewardInput!){redeemCommunityPointsCustomReward(input:$i){redemption{id} error{code}}}',
      { i: { channelID: channelId, cost: r.cost, prompt: r.prompt || null, rewardID: r.id, title: r.title, transactionID: txid() } });
    const p = res && res.data && res.data.redeemCommunityPointsCustomReward;
    return p && !p.error && !res.errors ? { redeemed: true } : { error: why(res, p) };
  }

  try {
    if (a.op === 'redeem') return await redeem(a.channelId, a.reward);
    const j = await gql('query($login:String!){currentUser{id login} user(login:$login){id channel{self{communityPoints{balance availableClaim{id}}}' +
      ' communityPointsSettings{customRewards{id title prompt cost isEnabled isPaused isInStock cooldownExpiresAt}}}}}', { login: a.channel });
    if (j.failed) return { error: j.failed };
    const user = j.data && j.data.user;
    if (!user || !user.channel) return { error: 'canal não encontrado' };
    const cp = user.channel.self && user.channel.self.communityPoints;
    const me = j.data.currentUser;
    if (!me) return { error: 'não entrou na Twitch nesta conta' };
    const read = cp && typeof cp.balance === 'number' ? cp.balance : null;
    const out = { channelId: user.id, login: me.login, read, points: read };
    const rewards = ((user.channel.communityPointsSettings && user.channel.communityPointsSettings.customRewards) || [])
      .filter((r) => r.isEnabled && isPokeidle(r))
      .map((r) => ({ id: r.id, title: r.title || '', prompt: r.prompt || null, cost: r.cost, blocked: blocked(r) }))
      .sort((x, y) => x.cost - y.cost);
    out.rewards = a.words.map((w) => rewards.filter((r) => new RegExp(w, 'i').test(r.title)));
    if (a.op === 'read') return out;

    // tick: baú e, se pedido, o resgate automático do bônus escolhido.
    if (a.claim && cp && cp.availableClaim && cp.availableClaim.id) {
      const k = await gql('mutation($i:ClaimCommunityPointsInput!){claimCommunityPoints(input:$i){claim{id} currentPoints error{code}}}',
        { i: { channelID: user.id, claimID: cp.availableClaim.id } });
      const p = k && k.data && k.data.claimCommunityPoints;
      if (p && !p.error && !k.errors) { out.claimed = true; if (typeof p.currentPoints === 'number') out.points = p.currentPoints; }
      else out.claimError = why(k, p);
    }
    // `refund`: saldo (antes do baú) que mostra que o último resgate voltou pela segunda vez: não gasta.
    if (a.spendKind == null || out.points == null || (a.refund != null && read >= a.refund)) return out;
    const packs = out.rewards[a.spendKind] || [];
    const open = packs.filter((r) => !r.blocked && r.cost <= out.points);
    const pick = a.pack === 'min' ? open[0] : open[open.length - 1];
    if (!pick) return out;
    const r = await redeem(user.id, pick);
    return Object.assign(out, r.redeemed ? { redeemed: pick.title, spent: pick.cost } : { redeemError: r.error });
  } catch (e) {
    return { error: 'sem resposta da Twitch: ' + ((e && e.message) || e) };
  }
})
