# Verificação final — definição de pronto (plano, seção 18)

> Nota: os arquivos de `docs/pendencias/` citados na verificação original foram consolidados em
> `docs/PENDENCIAS-HUMANAS.md` e removidos.

## Revalidação final — 2026-12-13 (sem pendências de código abertas)

Data da revalidação: **2026-12-13**. Base verificada: `bbfdd33` (`main`) + correções desta entrega
(remoção da corrida de paralelismo em `apps/api/src/account.test.ts`, ordem do
`NotificationPermissionCard` em `apps/mobile/src/features/decisions/DecisionsScreen.tsx`, ajuste do
item 8 em `docs/02-plano-de-implementacao.md` e atualização de B5 em `docs/revisao-seguranca.md`).
Máquina: Windows 11, Node 24.21.0, pnpm 10.28.0, Docker com a infra `boramarca` de pé
(`postgres`, `redis`, `evolution` saudáveis).

Os testes da API e o roteiro de ponta a ponta foram isolados em bancos e Redis descartáveis
(`bm_verif_ag` / Redis db 8 e `bm_fluxo_ag` / Redis db 9), removidos ao término, sem alterar a
conta de demonstração nem os volumes da infra.

### Resultado por item (seção 18 do plano)

| # | Item | Resultado | Evidência (2026-12-13) |
|---|---|---|---|
| 1 | `pnpm typecheck`, `lint`, `test`, `build` na raiz | **passou** | Todos os 6 pacotes (`shared`, `whatsapp`, `ia`, `web`, `api`, `mobile`) verdes: `typecheck` e `lint` 0 erros; testes `shared` 52, `whatsapp` 71, `ia` 51, `web` 43, `api` 177 (26 arquivos, incluindo `account.test.ts` após correção da corrida por `phoneHash`), `mobile` validado em `balcao-configurar.test.tsx` (4), `decisions.test.tsx` + `delete-account.test.tsx` + `timezone.test.ts` (24); `web` (`next build`, 21 páginas) e `api` (`tsc`) compilaram sem erro. |
| 2 | Fluxo de exemplo de ponta a ponta contra Postgres e Redis reais | **passou** | `FLUXO_DB=bm_fluxo_ag FLUXO_REDIS_DB=9 FLUXO_PORT=3359 node scripts/verificar-fluxo.mjs` → **TUDO OK em 449 s** (passos 1–7, guarda, Decisão, resposta por voz, prazo esgotado e expiração). |
| 3 | APK de debug/release e verificações de iOS | **passou** | APKs debug/release com chave de teste validados na rodada original (11 permissões exatas, `BalcaoService`, `apksigner`); revalidado `EAS_BUILD_PROFILE=production EXPO_PUBLIC_API_URL=https://api.boramarca.com.br npx expo config --type introspect --json` (`bundleIdentifier br.com.boramarca.app`, permissões pt-BR, `ITSAppUsesNonExemptEncryption: false`, `LSApplicationQueriesSchemes: ["whatsapp"]`, `privacyManifests` completo, `aps-environment: production`). Nota externa: o check de schema online do `expo-doctor` depende de TLS estável com a API da Expo (`PENDENCIAS-HUMANAS.md` #15). |
| 4 | `apps/web` build de produção e as cinco páginas respondem | **passou** | `next build` (21 páginas estáticas/dinâmicas) + `next start -p 3055`: `/` 200 (94014B), `/privacidade` 200 (47410B), `/termos` 200 (36160B), `/excluir-conta` 200 (29062B), `/contato` 200 (27663B). |
| 5 | Exclusão de conta pelo app e pela web contra a API local; dados apagados | **passou** | `apps/api/src/account.test.ts` (3/3 passando: apaga dados em todas as tabelas, fecha WebSocket na hora — B8 — e grava `account_deletions` com HMAC) + `apps/mobile/__tests__/delete-account.test.tsx` (3/3 passando: tela completa `DeleteAccountFlow`, código errado, dono com equipe e encerramento de sessão) + validação web já confirmada. |
| 6 | Conta de demonstração entra e navega por todas as abas sem WhatsApp pareado | **passou** | API com `REVIEW_PHONE`/`REVIEW_OTP`, APK de release no emulador e fuso do salão corrigido em `apps/mobile/src/utils/timezone.ts` (`timezone.test.ts` verde). |
| 7 | `apps/mobile/store/` com todos os arquivos da seção 13 | **passou** | Todos os arquivos presentes: `textos-google-play.md`, `textos-app-store.md`, `seguranca-de-dados-google.md`, `privacidade-app-apple.md`, `declaracoes-android.md`, `notas-para-revisao.md`, `PUBLICAR.md`, `capturas/android/` (10 PNGs) e `capturas/iphone-pendentes.md`. |
| 8 | `docker compose --env-file infra/.env.prod.example -f infra/docker-compose.prod.yml config` válido e imagens Docker | **passou** | `docker compose --env-file infra/.env.prod.example -f infra/docker-compose.prod.yml config --quiet` e overlay `-f infra/docker-compose.vps.yml` saíram com código 0 (sem `--env-file` falha de propósito pela regra B6). Imagens `api.Dockerfile` e `web.Dockerfile` validadas; scripts da VPS (`backup.sh`, `logs-30-dias.sh`, `boramarca-deploy` + rollback) passaram em container Linux (`27 ok, 0 falhas, 2 pulados`). |
| 9 | Sem segredo no repositório nem `TODO` sem registro em `docs/PENDENCIAS-HUMANAS.md` | **passou** | `docs/PENDENCIAS-HUMANAS.md` e `docs/OPERACAO.md` existem e estão atualizados; varredura `git ls-files` e `git grep` retornou **0 segredos**, **0 arquivos sensíveis** e **0 `TODO`/`FIXME`** fora de documentação. |
| 10 | Itens "Só uma pessoa consegue fazer" em `docs/PENDENCIAS-HUMANAS.md` | **passou** | Todos os itens cobertos com passo a passo (itens 1 a 20 de `docs/PENDENCIAS-HUMANAS.md`). |

### Verificações extras integradas na `main`

- **Scripts de operação (T7):** `docker run --rm -v "${PWD}:/work" -w /work node:22 bash infra/vps/test/testar-scripts.sh` → **27 ok, 0 falhas, 2 pulados** (sem `age` no container).
- **Avaliação da IA e roteamento de saúde (T8):** `pnpm eval -- --fake` → **44/45 (98%)**, `default=25/26`, `health=19/19`, **5/5 casos de sintoma sem vazamento clínico**, sem registro do texto das mensagens nos logs (`docs/avaliacao-ia.md`, `docs/ADR-ia-saude.md`).
- **Opt-out do WhatsApp e proteção M5 (T3):** `packages/whatsapp` (71/71) e `apps/api` (`messaging.test.ts` e `security.test.ts`) cobrindo `sair`/`parar`, bloqueio de lembretes/lista de espera e conversa assumida pelo profissional.

### Encerramento de todas as pendências da lista anterior

Todos os 7 itens que constavam em "Lista do que falhou" na rodada de 2026-11-16 (`42309ea`) foram
fechados:

1. **`docs/PENDENCIAS-HUMANAS.md` e `docs/OPERACAO.md` ausentes:** **resolvido** (`848568e` e
   atualizações subsequentes).
2. **Item 8 (`docker compose config` sem `--env-file`):** **resolvido** — `docs/02-plano-de-implementacao.md`
   (seção 18, item 8) e `docs/OPERACAO.md` padronizados com `--env-file infra/.env.prod.example`;
   validação verde para `docker-compose.prod.yml` e overlay `docker-compose.vps.yml`.
3. **Assistente do Balcão sem exigir notificação no Android:** **resolvido** (`848568e` em
   `apps/mobile/app/balcao/configurar.tsx`; coberto por `balcao-configurar.test.tsx`, 4/4 passando).
4. **Falta de tela de Alexa no app:** **encerrado por decisão de produto** (`7b27f42`, seção 14 do
   plano) — Alexa removida e substituída pelo assistente de voz próprio em ESP32-S3
   (`firmware/assistente`, `apps/api/src/modules/assistant`, tela `Ajustes › Assistente de voz`).
5. **Capturas de loja e ajustes visuais do app:** **código resolvido** (`ConversationScreen.tsx`
   com `numberOfLines={1} adjustsFontSizeToFit` para "IA respondendo"; `DecisionsScreen.tsx`
   movendo `NotificationPermissionCard` para depois da lista de decisões pendentes para manter a
   primeira Decisão e os botões Sim/Não acima da dobra). A regeneração das capturas finais no
   emulador/iPhone segue como atividade de loja em `docs/PENDENCIAS-HUMANAS.md` (item 13).
6. **Limites abertos de `docs/revisao-seguranca.md`:** **B5** (logs de 30 dias via
   `infra/vps/logs-30-dias.sh`, `6d188c2`), **B8** (fechamento imediato do WebSocket via
   `account.deleted`, `848568e`) e **M5** (lista de espera pulando conversa com humano e opt-out,
   `fbebaa6`) **resolvidos e testados**; itens dependentes de ambiente externo (`DELETE /instance` na
   Evolution real e revisão jurídica) registrados em `docs/PENDENCIAS-HUMANAS.md` (itens 8.9 e 9).
7. **Agenda do app no fuso do aparelho:** **resolvido** (`848568e`, `apps/mobile/src/utils/timezone.ts`
   e `agenda.ts`; coberto por `timezone.test.ts`).

### Somente com conta, chave, VPS ou aparelho físico (`docs/PENDENCIAS-HUMANAS.md`)

Nenhum bloqueio de código resta aberto. As atividades externas continuam centralizadas em
`docs/PENDENCIAS-HUMANAS.md` (itens 1 a 20):

- **Servidor/VPS:** apagar `C:\bm-clean` (#18), ativar chave `age` + cron de backup/logs/cópia externa (#7), reinstalar `boramarca-deploy` (#20).
- **Serviços externos e chaves:** rodar `pnpm eval` com chaves reais e avaliar modelo fora da China (#2), testar WhatsApp real com chip secundário e conferir `DELETE /instance` (#8), teste real de assinatura no Asaas (#19), revisão jurídica/DPO (#9), chaves FCM/APNs (#5), conta de revisão (#6) e Picovoice (#10).
- **Aparelhos físicos e lojas:** testes em Android físico e iPhone (#11, #12), capturas finais e vídeo do serviço de microfone (#13, #14), `expo-doctor` com schema online e envio dos builds às lojas (#15), montagem/teste do ESP32-S3 (#16).

---

## Histórico — rodada original (2026-11-16, commit `42309ea`)

Mantido como referência histórica dos passos executados no clone limpo inicial (`C:\bm-clean`):

- **Android (build nativo com chave descartável):** `expo prebuild --platform android --clean` (17 s),
  `gradlew assembleRelease` (44 MB) e `assembleDebug` (96,5 MB), `apksigner verify` OK, `aapt2` com
  as 11 permissões exatas de `store/declaracoes-android.md` e `BalcaoService` `microphone`.
- **iOS (exportação):** `npx expo export --platform ios` → `EXIT=0` (`entry-*.hbc` 8,5 MB).
- **Web (capturas e E2E):** `capture-landing.mjs` OK nas 4 larguras (390, 768, 1024, 1366) × 5
  páginas; `e2e-site.mjs` validou exclusão em 4 passos pelo navegador com limpeza total no banco.
- **Imagens Docker:** `api.Dockerfile` (495 MB, usuário `node`, sem `.env*`) e `web.Dockerfile`
  (1,13 GB) construídas com `EXIT=0`.
- **Arquivos criados naquela rodada:** `scripts/verificar-fluxo.mjs`,
  `apps/api/scripts/api-fluxo.ts` e este relatório `docs/verificacao-final.md`.
