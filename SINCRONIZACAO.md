# Sincronização com o original (zahduk/guia-do-exilado)

O workflow `sync-upstream.yml` (segunda e quinta, 9h UTC) tenta mesclar `upstream/main` e abrir um PR. Se houver conflito, ele **não abre
PR**, aborta o merge, lista no resumo da execução os arquivos em conflito e termina vermelho (`scripts/sync-upstream.mjs`; teste:
`npm run test:sync-upstream`). As issues deste repositório estão desativadas: o resumo da execução é o único lugar onde o aviso aparece.

## Estado em 29/12/2026

Última sincronização que funcionou: base comum de 11/12 (`7505118`). Desde então o original andou **135 commits** (v0.8.6 → v0.14.0, 28/12) e a edição
NuvyTech **31** (até `v0.8.6-nuvy.14`). As cinco execuções desde 15/12 falharam. O `git merge upstream/main` dá **40 arquivos em conflito, 100
trechos** (conferido em 29/12 sobre a main `0f4a4c9`, sem commitar o merge):

| Área | Arquivos em conflito | O que bate |
| --- | --- | --- |
| Configuração e IPC | `ipc/models.ts` (4), `ipc/types.ts`, `main/src/app/ipc.cjs` (2), `main/src/main.cjs`, `main/src/app/updater.cjs`, `renderer/src/web/background/{config,channel}.service.ts` | A edição tem `updates: { autoCheck }`, `ui.deeplKey`, `follow.planner/filterRules`, `gameTree` e o widget `profit`; o original trocou por `updates: { mode: 'auto'\|'check'\|'off' }` e acrescentou `welcomed`, `motion`, `sideMini`, `rewardsScan`, `treq`, `whiteboard`, `castles`, `sessions`. As duas listas precisam coexistir, e o `mode` do original substitui o `autoCheck` (a edição usa o `REPO` próprio em `updater.cjs`). |
| Minha build / planejador | `main/src/follow/{follow-ipc,follow-store,import-mobalytics}.cjs`, `renderer/src/web/builds/follow/{follow-notes.component.ts,follow-page.component.{html,ts}}` | Envio ao Planejador do jogo, importação do arquivo oficial do Mobalytics e notas traduzidas (DeepL) da edição contra a reescrita do original no mesmo fluxo. |
| Árvore passiva | `renderer/src/web/passive-tree/tree-overlay.component.{html,scss,ts}`, `tree-paint.ts`, `scripts/test-tree-geometry.mjs`, `settings-hotkeys.component.ts`, `main/src/shortcuts/clipboard-watch.cjs` | Alinhamento automático, calibração em 2 cliques e tecla do jogo (edição) contra mudanças do original na mesma tela. |
| Avaliação de mapa / preço | `renderer/src/web/item-check/item-verdict.component.{html,ts}`, `scripts/test-waystone-price.mjs` (add/add), `main/src/trade/trade.cjs`, `lootfilter.component.html` | A edição acrescenta o preço do mapa pelo trade (`map-check/waystone-price*`); o original reescreveu o `item-verdict` (agora usa `ItemHeadComponent`) e criou **a sua própria checagem de preço de waystone** (`waystone-trade*`, e um `test-waystone-price.mjs` diferente, com o mesmo nome). É decisão de produto: manter as duas, ou ficar com a do original. |
| Lucro / widgets | `main/src/windowing/widgets.cjs` (3), `renderer/src/web/tools/{tools.component.{html,ts},widget-sync.service.ts}`, `renderer/src/web/tools/widgets.scss` (apagado no original e alterado na edição) | A calculadora e o mini HUD de lucro (edição) dependem de `widgets.cjs`/`widgets.scss`; o original reorganizou os widgets e apagou o `widgets.scss`. |
| Textos e telas | `renderer/src/web/i18n/{en,pt-BR}.ts` (6 cada), `settings-version.component.html`, `shell.component.html` | Em geral é manter os dois lados; o `check:i18n` pega o que ficar faltando. |
| Outros | `README.md`, `docs/SEGURANCA.md`, `package.json` (4), `package-lock.json` (2), `main/src/host-files/log-session.cjs`, `main/src/pob/pob2-data.cjs` | O README e o `package.json` levam o nome, o `appId` e a versão `-nuvy.N` da edição. O lock se regenera com `npm install` depois. |

## Como resolver (decisão e teste pedem uma pessoa com o app aberto)

1. `git fetch upstream && git checkout -B sync/upstream origin/main && git merge upstream/main`.
2. Resolver a configuração (`ipc/*`, `config.service`) primeiro: o resto depende dela. Depois "Minha build", árvore, mapa e lucro.
3. Regenerar `package-lock.json` (`npm install`), rodar `npm run check:ipc`, `npm run check:i18n`, `npm run test:security`, `npm run build` e `npm test`.
4. Abrir o PR, **abrir o app** e conferir à mão as telas da edição (Lucro, Minha build, Árvore, avaliação de mapa), que nenhum teste automático cobre.
5. Depois do merge, com a CI da `main` verde nesse commit, publicar `v0.14.0-nuvy.1` (a tag dispara o `release-nuvy.yml`, que recusa commit fora da `main` ou sem CI verde).

Para os conflitos não voltarem: manter o código da edição em arquivos e componentes próprios (a calculadora de lucro já é, em `tools/profit*`), editar
o mínimo possível nos arquivos do original, ou propor ao autor a calculadora de lucro e voltar a distribuir só o original.
