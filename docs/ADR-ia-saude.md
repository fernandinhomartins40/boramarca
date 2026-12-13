# ADR: Roteamento de modelos de IA para contas de saúde (B-09)

> Data: **13/12/2026**
> Status: **Arquitetura implementada; escolha do modelo comercial pendente de avaliação real na FusAI e revisão jurídica**
> Referências: [`docs/01-analise.md`](01-analise.md) §5 item 2, [`docs/PENDENCIAS-HUMANAS.md`](PENDENCIAS-HUMANAS.md) itens 2 e 9, [`packages/ia/README.md`](../packages/ia/README.md)

## Contexto

O Bora Marca atende profissionais de beleza, bem-estar, aulas e também da área de saúde (`HEALTH_PROFESSIONS` em `packages/shared/src/salon.ts`: `fisioterapeuta`, `psicologo`, `dentista`).

Mesmo com a redução de dados aplicada em `buildContext` (vai apenas o primeiro nome do cliente, telefones/e-mails/números longos são mascarados, outros clientes do dia viram apenas `ocupado`, e `stripClinical` bloqueia termos clínicos de campos persistidos), o simples fato de alguém agendar consulta com um psicólogo, dentista ou fisioterapeuta constitui **dado pessoal sensível** sob a LGPD (art. 11) e envolve transferência internacional de dados (art. 33).

Em produção, o modelo padrão configurado via FusAI usa `fuse/deepseek-chat` (DeepSeek, hospedado na China) com reserva `fuse/auto`. Antes de lançar comercialmente para profissionais de saúde, o produto precisa conseguir direcionar essas contas para modelos hospedados fora da China, mantendo modelo principal e reserva independentes.

## Decisão arquitetural (implementada)

1. **Classificação por tipo de conta (`AccountType`):**
   - `accountTypeFor(professions)` em `packages/ia/src/llm.ts` classifica contas com qualquer profissão em `HEALTH_PROFESSIONS` como `'health'` e as demais como `'default'`.
2. **Roteador dedicado (`AccountLlmRouter` / `createLlmRouterFromEnv`):**
   - Contas `'default'` usam `LLM_PRIMARY_*` (principal) e `LLM_FALLBACK_*` (reserva).
   - Contas `'health'` usam `LLM_HEALTH_PRIMARY_*` (principal) e `LLM_HEALTH_FALLBACK_*` (reserva).
   - **Isolamento de reserva (LGPD):** quando `LLM_HEALTH_PRIMARY_*` está configurado, o cliente de saúde **nunca** cai para `LLM_FALLBACK_*`. Em caso de falha do principal de saúde, usa apenas `LLM_HEALTH_FALLBACK_*` (se configurado) ou aciona o fallback seguro de produto (`perguntar_ao_profissional` / IA indisponível).
   - **Suporte a gateway único ou provedor separado:**
     - Se `LLM_HEALTH_PRIMARY_BASE_URL` for omitido (ex.: mesma instância da FusAI, trocando apenas o identificador do modelo), herda `LLM_PRIMARY_BASE_URL` e `LLM_PRIMARY_API_KEY`.
     - Se `LLM_HEALTH_PRIMARY_BASE_URL` apontar para outro host, exige `LLM_HEALTH_PRIMARY_API_KEY` própria, impedindo vazamento acidental de chaves entre provedores.
     - O mesmo vale para `LLM_HEALTH_FALLBACK_*` em relação ao `healthPrimary`.
   - **Compatibilidade retroativa:** enquanto `LLM_HEALTH_PRIMARY_*` estiver vazio, `AccountLlmRouter` compartilha o cliente `'default'` (e sinaliza `hasDedicatedHealth = false`), sem quebrar contas já existentes.
3. **Pontos integrados na API (`apps/api`):**
   - Mensagens recebidas do WhatsApp (`apps/api/src/modules/whatsapp/inbound.ts`).
   - Interpretação de resposta livre a Decisões (`apps/api/src/modules/decisions/service.ts`).
   - Comandos de voz no Modo Balcão / assistente (`apps/api/src/modules/voice/service.ts`).
4. **Privacidade nos logs:**
   - Nem o roteador nem o runner de avaliação (`packages/ia/evals/`) logam conteúdo de mensagens.

## Opções de modelo fora da China para contas de saúde (pendente decisão final)

Todos os candidatos abaixo usam o formato OpenAI Chat Completions com _tool calling_ e podem ser trocados apenas por variáveis de ambiente:

| Opção | Jurisdição / hospedagem | Prós | Pontos a conferir antes de ativar |
|---|---|---|---|
| **A. Modelo EUA/UE via FusAI** (apenas `LLM_HEALTH_PRIMARY_MODEL` e `LLM_HEALTH_FALLBACK_MODEL`) | Depende do provedor subjacente configurado na rota da FusAI | Faturamento e chave únicos; zero mudança de infraestrutura | Conferir no painel da FusAI quais modelos com hospedagem EUA/UE (ex.: OpenAI, Anthropic, Google) têm garantia de zero retenção e rodam com >= 80% no `pnpm eval` |
| **B. Provedor direto EUA/UE (ex.: OpenAI como primário + OpenRouter EUA/UE como reserva)** | EUA (OpenAI) e EUA/UE (OpenRouter com política de zero retenção / roteamento UE) | Contrato direto com DPA de dados; independência total da rota padrão | Custo separado em dólar; conferir na documentação oficial do provedor os modelos atuais e termos de retenção zero |
| **C. Qwen na região EUA (Virgínia, Model Studio)** | Infraestrutura nos EUA (Alibaba Cloud US) | Baixo custo e compatibilidade OpenAI já conhecida | Avaliar com o jurídico se a sede societária (Alibaba) atende ao critério exigido para dados de saúde |

**Recomendação preliminar:** começar pela **Opção A (via FusAI)** se a FusAI oferecer um par primário + reserva explicitamente hospedado nos EUA/UE com política de não treinamento/retenção e >= 80% no `pnpm eval`; caso contrário, usar **Opção B** com `LLM_HEALTH_PRIMARY_*` e `LLM_HEALTH_FALLBACK_*` apontando para provedores diretos nos EUA/UE.

## Pendências para fechamento completo de B-09

1. Verificar no catálogo atual da FusAI os modelos fora da China disponíveis com _tool calling_ e política de privacidade compatível.
2. Rodar `pnpm eval` real com as variáveis `LLM_HEALTH_*` preenchidas e registrar o acerto (>= 80%) em [`docs/avaliacao-ia.md`](avaliacao-ia.md).
3. Obter validação jurídica sobre art. 11 e art. 33 da LGPD e atualizar a política de privacidade (`docs/PENDENCIAS-HUMANAS.md`, item 9) antes do lançamento comercial para saúde.
