# Bora Marca: divisão do plano entre agentes

> Base: `docs/produto/PLANO-DE-PRODUTO.md`, seção 9 (tarefas 1 a 8). Criado em 13/12/2026.

## Fluxo (sempre na `main`, sem branch e sem PR)

1. Cada agente trabalha **na sua própria pasta** (`C:\FuseDev\boramarca-<agente>`, cópia da `main` sem branch) e **não faz commit nem push**.
2. Ao terminar uma tarefa, o agente deixa as alterações na pasta e escreve um resumo em `C:\FuseDev\agentes-prompts\<agente>-t<N>.md`, com o que mudou e o que ficou pendente.
3. **O Claude integra:** traz as alterações para `C:\FuseDev\boramarca` (`main`), revisa, roda `pnpm typecheck`, `pnpm lint`, `pnpm test` e `pnpm build`, faz o commit na `main` e o push. **Cada push na `main` faz deploy.** Commit só de documentação leva `[skip ci]`.
4. Antes da próxima tarefa, o agente atualiza a sua pasta com `git fetch` e `git checkout --detach origin/main`.

Regras do código: as de `CLAUDE.md` e de `docs/03-agentes.md` §2. Nada roda na VPS, nada mexe em conta real e nada de segredo no repositório.

## Atribuição

| Agente | Pasta | Fila, na ordem | Por quê |
|---|---|---|---|
| **Claude** | `C:\FuseDev\boramarca` (`main`) | T1 `CLAUDE.md` → T3 Proteção do número na Evolution → T2 Adaptador WhatsApp Cloud API; e integra o trabalho dos outros | Todo o `packages/whatsapp` com um só dono |
| **Codex** (`gpt-6.1-sol`, esforço baixo) | `C:\FuseDev\boramarca-codex` | T4 Link público de agendamento e preços na landing → T5 Sinal por Pix (**só o ADR; espera o Charles aprovar**) | Agenda, salão, painel web e app |
| **Antigravity** (Gemini 4 Carbon, médio) | `C:\FuseDev\boramarca-antigravity` | T7 Operação e T8 Avaliação da IA (já na `main`) → T6 Relatório de valor (sem migração Drizzle) | Infra, `packages/ia` e o relatório |

## Ordem de execução

1. **Onda 1:** Claude faz T1, Codex faz T4 e Antigravity faz T7.
2. **Onda 2:** Claude faz T3, Codex faz T6 e Antigravity faz T8.
3. **Onda 3:** Claude faz T2. Codex escreve o ADR da T5 e para.
4. O Claude integra cada tarefa assim que ela termina. T2 entra depois de T4, porque as duas criam migrações Drizzle, e a segunda a entrar regenera a sua.
5. Depois da aprovação do ADR: implementar a T5.

Itens de cada tarefa (de B-02 a B-41), critérios de aceite e prompts: ver o plano, seção 9.

## Fora do alcance dos agentes (Charles)

Chip e teste real do WhatsApp (B-01), cobrança real no Asaas (B-07), cron e chave age na VPS (B-06), conta Meta Business, jurídico, chaves de push e lojas, repositório público ou privado e a decisão do sinal por Pix.
