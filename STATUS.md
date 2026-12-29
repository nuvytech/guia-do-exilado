# Status — Guia do Exilado (edição NuvyTech)

> Conferido em 2026-12-29 sobre a main `0f4a4c9`.

Aplicativo de desktop (Windows) para Path of Exile 2, fork do [Guia do Exilado](https://github.com/zahduk/guia-do-exilado) (MIT). Não há servidor:
os usuários baixam o `.exe` das Releases. Este arquivo diz onde o produto está hoje e aponta para os outros documentos.

## Estado operacional

- **Distribuído, mas parado em uma versão velha.** A última Release é `v0.8.6-nuvy.14` (16/12). O original está em `v0.14.0` (28/12): a edição está
  **135 commits atrás** e os usuários dela não recebem as correções do original (o atualizador só olha `nuvytech/guia-do-exilado`,
  `main/src/app/updater.cjs`).
- A sincronização automática falha desde 15/12 (cinco falhas seguidas) por **40 arquivos em conflito**: `SINCRONIZACAO.md`.

## Implantado

- Não há "deploy": a versão no ar é a da última Release marcada como "Latest" (https://github.com/nuvytech/guia-do-exilado/releases/latest,
  hoje `v0.8.6-nuvy.14`). O `.exe` é gerado por `release-nuvy.yml` ao enviar a tag `v*`, que confere que a tag é igual à versão do `package.json`.
- O app instalado mostra a própria versão em Configurações > Versão. O atualizador confere o SHA-256 que o GitHub calcula para cada arquivo
  (`updater.cjs`).
- O app não é assinado (o Windows avisa "aplicativo não reconhecido").

## Testes

- Até este PR **a main não tinha CI nenhum**: o fork nunca trouxe o `ci.yml` do original. Só o `release-nuvy.yml` roda `check:i18n` e
  `test:updater` antes de gerar a Release. O `ci.yml` novo roda em todo push e PR (Windows): `check:ipc`, `check:i18n`, `build` e `npm test`.
- O `npm test` roda todos os `test:*` do `package.json`; testes que precisam de dados locais do autor se pulam sozinhos.
- Primeira execução na main de hoje (PR #4, Windows, 29/12): `npm ci`, `check:ipc`, `check:i18n` e `build` **passam**; `npm test` tem
  **4 scripts vermelhos**: `test:lang` (precisa das listas do trade salvas pelo app: no original ele se pula sozinho, aqui falha),
  `test:travel` (`TypeError ... reading 'size'` em `main/src/trade/trade.cjs:388`, `spentTokens` indefinido), `test:lootfilter` ("replaying on
  a newer version lists what no longer fits": 0 !== 1) e `test:follow`. Não foi investigado se são bugs da edição ou do teste (a mesma
  suíte do original, v0.14, tem versões novas desses scripts). Resultados: https://github.com/nuvytech/guia-do-exilado/actions
- Nenhum teste cobre as telas por dentro do app: isso é à mão.

## Funcionalidades e flags

Segundo o código (`ipc/models.ts`). Nada disto foi conferido com o app aberto.

| Funcionalidade | Estado | Observação |
| --- | --- | --- |
| Calculadora e HUD de lucro (aba Lucro) | existe, ligada | Só da edição; usa `profit*` e `widgets.cjs`. |
| Planejador do jogo e regras do filtro ao importar a build | `follow.planner` ligada por padrão | `filterRules` desligada. |
| Notas do autor traduzidas (DeepL) | desligada sem chave | Precisa de `ui.deeplKey`; a chave nunca vai para o log. |
| Verificação de atualização | `updates.autoCheck` | No original isto virou `updates.mode`. |
| Preço do mapa pelo trade | ligada | Existe também uma checagem própria no original (v0.14). |

## Pendências conhecidas

- Resolver o merge com o original (40 arquivos) e publicar `v0.14.0-nuvy.1`: `SINCRONIZACAO.md`. Exige abrir o app para conferir as telas.
- Decisão de produto: manter o preço de mapa da edição ou ficar com a checagem de waystone do original (as duas coexistem mal).
- O `sync-upstream.yml` falha sem ninguém ver (issues desativadas): agora lista os conflitos no resumo da execução; considerar avisar por e-mail do GitHub Actions.
- Sem assinatura de código do `.exe`.

## Documentos

- `README.md`, `NOTICE.md`, `LICENSE` (MIT, crédito ao zahduk)
- `SINCRONIZACAO.md`, `docs/SEGURANCA.md`, `docs/PRIVACIDADE.md`, `docs/POLITICAS_GGG.md`
