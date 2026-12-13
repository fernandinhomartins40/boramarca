# Bora Marca: divisão do plano entre agentes

> Base: `docs/produto/PLANO-DE-PRODUTO.md`, seções 7 (inventário B-01 a B-44) e 9 (tarefas T1 a T8). Criado em
> 13/12/2026; redistribuído no mesmo dia para cobrir todo o inventário que só depende de código.

## Fluxo (sempre na `main`, sem branch e sem PR)

1. Cada agente trabalha **na sua própria pasta** (`C:\FuseDev\boramarca-<agente>`, HEAD destacado) e percorre **a fila
   inteira sem parar**: um **commit local** por tarefa, **nunca push**. O resumo de cada tarefa vai para
   `C:\FuseDev\agentes-prompts\<agente>-resumo.md`, que termina com "FILA CONCLUÍDA".
2. Os agentes rodam desacoplados da sessão do Claude (`C:\FuseDev\agentes-prompts\rodar-agente.ps1`), então não param
   quando a sessão fecha.
3. **O Claude integra:** `git cherry-pick` do commit do agente na `main`, revisa, renumera migração Drizzle se houver
   conflito, roda `pnpm typecheck && pnpm lint && pnpm test && pnpm build` e faz o push. **Cada push na `main` faz
   deploy.** Commit só de documentação leva `[skip ci]`.

Regras do código: as de `CLAUDE.md` e de `docs/03-agentes.md` §2. Nada roda na VPS, nada mexe em conta real e nada de
segredo no repositório.

## Estado

Na `main`: T1, T3 (B-05, B-41), T7 (B-31 a B-34), T8 (B-08, B-09). Backup e logs (B-06) já estavam. Pausar a IA (B-21)
já existe no app.

## Atribuição

| Agente | Fila, na ordem | Área |
|---|---|---|
| **Codex** (`gpt-6.1-sol`, esforço baixo) | T4 (B-11, B-22) → T5 só o ADR (B-12) → B-13 política de falta → B-16 avaliação pós-atendimento → B-17 reativação → B-20 importar CSV → B-42 exportar CSV → B-15 pacotes | Agenda, salão, clientes, painel e app |
| **Antigravity** (Gemini 4 Carbon, médio) | T6 (B-18) → B-23 páginas por profissão → B-27 central de ajuda → B-26 e-mails do teste → B-29 painel interno → B-28 2FA TOTP → B-35 E2E | Site, relatórios, segurança do painel, E2E |
| **Claude** | Integra os outros → T2 (B-02, depois da T4) → B-03 templates da Meta → B-04 medidor de mensagens → B-19 onboarding do WhatsApp → B-24 indicação → B-14 Google Agenda | `packages/whatsapp`, cobrança e integração |

## Fora do alcance dos agentes (Charles e terceiros)

Chip e teste real do WhatsApp (B-01), cobrança real no Asaas (B-07), jurídico e encarregado (B-10), vídeos do beta
(B-25), repositório público ou privado (B-30), chaves de push e aparelhos (B-36), lojas (B-37), chave da Picovoice
(B-38), aprovação do sinal por Pix antes de implementar a T5, e as decisões de produto da fase 3 (B-39, B-40, B-43,
B-44). Os templates (B-03) e a Google Agenda (B-14) ficam prontos com o falso e dependem de conta Meta e de app OAuth do
Google.
