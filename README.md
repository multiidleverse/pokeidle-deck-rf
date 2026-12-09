# PokeIdle Deck RF

Até 4 contas do [PokeIdle](https://pokeidle.io) numa janela, com ganhos, avisos, eco e lives. A recompra automática é do
[MultiIdleVerse Premium](https://multiidleverse.github.io/premium/) (R$ 9,90 por 30 dias, por Pix). Versão própria em Electron,
inspirada no [pokeidleDeck](https://github.com/darlanhms/pokeidleDeck) (MIT).

**Baixar:** https://multiidleverse.github.io/pokeidle-deck-rf/ (projeto de fã, não oficial). Um produto [MultiIdleVerse](https://multiidleverse.github.io/).

<a href="https://multiidleverse.github.io/pokeidle-deck-rf/video/deck-30s.mp4"><img src="docs/img/video-capa.jpg" width="300" alt="Vídeo de 30 segundos do PokeIdle Deck RF: clique para assistir"></a>

▶ [Assistir ao vídeo de 30 segundos](https://multiidleverse.github.io/pokeidle-deck-rf/video/deck-30s.mp4) (jogo de verdade, nicks borrados).

## Rodar

```
npm install
npm start
```

Instalador do Windows: `npm run dist` → `dist/PokeIdle Deck RF Setup <versão>.exe` (não assinado: no SmartScreen,
"Mais informações" → "Executar assim mesmo").

## O que faz

- **Contas:** 1 a 4, cada uma na própria partição (`persist:acc-<id>`), com login e dados separados. Layout
  automático, lado a lado, empilhado ou em abas; ampliar (Ctrl+1…4), zoom, silenciar, desligar, mover, renomear
  (duplo clique), remover e restaurar.
- **Cabeçalho:** nick, ouro, tempo jogando, estado da recompra e das lives, e os bônus das lives ativos com o
  tempo que falta.
- **Recompra** (Premium, nasce desligada): repõe poções, revives e pokébolas no NPC, com piso de ouro, poção pelo
  custo-benefício e opção de pô-la em 1º no "Usar Poções". A lógica de compra é um módulo fechado: o servidor do
  Premium (`src/premium.js` fala com ele) só o entrega com licença válida, e ele roda em memória. Sem o Premium,
  este repositório mostra o catálogo, guarda as regras e avisa estoque baixo, mas não compra nada.
- **Eco:** um clique de verdade numa conta se repete nas outras (campos de texto nunca).
- **ULTRA** e **menos animações**.
- **Lives:** players escondidos e mudos da Twitch e da Kick por conta (até 4 vagas por site), canais da lista
  oficial do jogo (no ar e com bônus ligado), vagas fixáveis, canais extras, vigia de vídeo parado, baú da
  Twitch, resgate automático (desligado por padrão; gasta assim que o saldo dá ou só quando o bônus estiver
  acabando), pausa de 1 h e bloqueio de anúncios nos players.
- **Central:** saldo de pontos por canal e resgate em um clique de cada pacote.
- **Ganhos:** ouro/h, XP/h, abates, capturas e shinies por conta, na sessão e no dia, contados como o próprio
  jogo conta a sessão de hunt (sem as compras). Histórico diário em `history.json` (120 dias).
- **Avisos do Windows** (cada um liga/desliga): shiny à vista e capturado, conta na tela de login, conta
  desconectada, recompra parada no piso de ouro, login da Twitch/Kick que saiu, resgate das lives parado e
  lembrete do Prey (cartela sem rolar no dia, uma vez por dia e por conta).
- **Avisos no celular** (opcional): os mesmos avisos vão para um canal seu do Discord, por um webhook que você
  cola no deck. O texto do aviso, com o nome da conta, sai do PC para o Discord.
- **Backup das contas:** um arquivo cifrado com a sua senha (scrypt + AES-256-GCM) com contas, configurações,
  histórico e os logins do jogo, da Twitch e da Kick. A licença Premium não entra.
- **Reconexão:** conta sem conexão por 90 s é recarregada, com espera crescente (3, 5, 10, 15, 30 min).
  Não recarrega na tela de login, nem quando o jogo diz que a conta foi aberta em outro lugar (4001).
- **Bandeja:** fechar deixa o deck rodando; menu com abrir, recarregar todas, silenciar todas, iniciar com o
  Windows (abre escondido, só no app instalado) e sair. `PokeIdle Deck RF.exe --quit` fecha o que está aberto.
- **Hunt parada:** aviso quando a conta conectada fica N min sem abate (opcional: recarregar).
- **Lucro líquido:** gastos (pokébolas jogadas, poções e revives usados, pelo preço do NPC) descontados do
  ouro; ouro/h líquido no cabeçalho.
- **Estoque baixo:** aviso para poção/revive/pokébola abaixo do mínimo quando a recompra daquele tipo está
  desligada.
- **Drops raros** (Boss Token, fragmentos, TM, tickets) contados e avisados; **aviso de preço de favorito**
  do Market vira aviso do Windows.
- **Ganhos:** gráfico do ouro líquido por dia, drops raros do dia e exportar CSV. O selo do Prey abre o Prey.
- **Hunts:** o botão mostra, por conta, o que cada hunt rendeu de verdade com o pokémon ativo (XP/h, líquido
  com loot/h e abates/h), medido pelo deck nos últimos 14 dias e guardado só no PC (`hunts.json`). O "por hora"
  só aparece a partir de 10 minutos de amostra. Não troca de hunt sozinho.
- **Versão nova:** confere a última release no GitHub; o app instalado baixa sozinho e instala ao clicar em
  "Reiniciar para atualizar" ou ao sair.
- **Primeiro acesso:** ao criar a conta, pergunta como você entra; para Google, mostra como trazer o login.
- **Modo leve:** conta fora da tela pausa as animações.
- **Em massa e atalhos:** recarregar todas (Ctrl+F5), silenciar todas, recompra ligada/desligada em todas,
  F5 recarrega a conta em foco.

## Testes

- `npm test`: jogo falso local (`test/fake-game.mjs`) — hook do socket, relatório, recompra sem Premium (não compra), eco, menos
  animações, ULTRA, lista de streamers, remover/restaurar, lives, importar sessão, ganhos, avisos, Prey,
  reconexão (queda, 4001, tela de login), histórico, ações em massa e F5.
- `node test/run-selftest.mjs hidden`: janela escondida por 2,5 min sem atrasar os relatórios.
- `npm run selftest:real`: abre o pokeidle.io de verdade numa conta temporária.
- `npm run selftest:player`: mede se um player da Twitch escondido toca.

Pontos, baú e resgate só dá para provar com uma conta logada na Twitch/Kick.

## Publicar uma versão

1. Suba `version` no package.json, rode `npm test` (com o deck fechado) e `npm run dist`.
2. Crie a release `vX.Y.Z` com quatro arquivos **do mesmo build**: `PokeIdle-Deck-RF-Setup-X.Y.Z.exe`, o
   `.blockmap` dele e `latest.yml` (os três servem à atualização automática) e uma cópia do instalador com o
   nome fixo `PokeIdle-Deck-RF-Setup.exe`, para onde o botão do site aponta.
3. O site fica em `docs/` (GitHub Pages, branch master). O deck avisa quem já usa pela última release.

## Riscos

Tocar lives escondidas para juntar pontos vai contra os termos da Twitch e da Kick. O PokeIdle permite
automação e até 4 contas por pessoa; passar disso, ou usar VPN, pode dar ban (veja os
[termos do jogo](https://pokeidle.io/terms)). O risco às contas é de quem usa.
