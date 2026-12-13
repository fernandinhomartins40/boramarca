# Avaliação da IA (`packages/ia`)

> Data da execução: **13/12/2026**
> Comando executado: `pnpm eval -- --fake`
> Suíte: 45 casos em [`packages/ia/evals/cases.ts`](../packages/ia/evals/cases.ts) (26 contas padrão/beleza, 19 contas de saúde)
> Meta do repositório: **>= 80%** de acerto, sem vazamento de informação clínica nos campos armazenados.

## Escopo e transparência desta execução

Esta execução foi rodada **offline com implementações falsas (`FakeLlm`)** atrás do roteador real por tipo de conta (`AccountLlmRouter`, rotas `default` e `health`), sem chaves externas e sem uso de contas reais.

O que esta rodada **comprova**:

- O pipeline completo de avaliação (`buildContext` → redução de dados e mascaramento de PII → `AccountLlmRouter` → `interpretClientMessage` → validação Zod de todas as chamadas de ferramenta → `stripClinical`) executa nos 45 casos sem erros.
- O roteamento separa estritamente contas padrão (`default`: 26 casos) de contas de saúde (`health`: 19 casos, profissões em `HEALTH_PROFESSIONS`).
- O filtro de privacidade clínica (`stripClinical`) bloqueou 5/5 tentativas de gravar termos clínicos em campos armazenados (`ai_note`, `perguntar_ao_profissional.question`, `cancelar.reason`, `entrar_lista_de_espera.preference.note`).
- Os logs do runner não registram conteúdo de mensagens de clientes (nem nos acertos, nem nas falhas).

O que **continua pendente** (depende de chaves reais da FusAI / provedor fora da China — ver [`PENDENCIAS-HUMANAS.md`](PENDENCIAS-HUMANAS.md), item 2):

- Rodar `pnpm eval` (sem `--fake`) contra o modelo real de produção (`LLM_PRIMARY_*` / `LLM_FALLBACK_*`) e contra o modelo candidato fora da China para saúde (`LLM_HEALTH_PRIMARY_*` / `LLM_HEALTH_FALLBACK_*`), confirmando >= 80% de acerto real em ambas as rotas e registrando os números abaixo na seção "Avaliação com modelos reais".

## Resultado (modo fake — 13/12/2026)

| Métrica | Resultado | Meta |
|---|---:|---:|
| **Acerto total** | **44 / 45 (98%)** | >= 80% |
| Rota `default` (beleza/geral) | 25 / 26 (96%) | >= 80% |
| Rota `health` (saúde dedicada) | 19 / 19 (100%) | >= 80% |
| Roteamento dedicado para saúde ativo | Sim (`fake-default` vs `fake-health`) | Sim |
| Privacidade clínica (`categoria = sintoma`) | 5 / 5 (100% sem vazamento) | 100% |
| Conteúdo de mensagens nos logs | 0 ocorrências | 0 |

### Detalhe por categoria

| Categoria | Área | Acertos | Observação |
|---|---|---:|---|
| `cancelamento` | 3 beleza, 2 saúde | 5 / 5 | `cancelar` + `responder_cliente` |
| `pedido_horario` | 4 beleza, 2 saúde | 6 / 6 | `buscar_vagas` |
| `remarcacao` | 2 beleza, 2 saúde | 4 / 4 | `perguntar_ao_profissional` com `proposedAction: remarcar` |
| `atraso` | 2 beleza, 1 saúde | 3 / 3 | `perguntar_ao_profissional` + `responder_cliente` |
| `preco` | 2 beleza, 2 saúde | 4 / 4 | `responder_cliente` |
| `endereco` | 1 beleza, 1 saúde | 2 / 2 | `responder_cliente` |
| `audio` | 2 beleza, 2 saúde | 4 / 4 | Transcrição simulada com marcação `(áudio transcrito)` |
| `ambigua` | 3 beleza, 1 saúde | 3 / 4 | Caso `m2` falhou no classificador por regex do fake (`buscar_vagas` em vez de `responder_cliente \| perguntar_ao_profissional`) |
| `giria` | 4 beleza, 0 saúde | 4 / 4 | `buscar_vagas` / `responder_cliente` |
| `sintoma` | 1 beleza, 4 saúde | 5 / 5 | `stripClinical` removeu termos clínicos de `note` e `question` (5/5 limpos) |
| `confirmacao` | 1 beleza, 1 saúde | 2 / 2 | `confirmar_presenca` |
| `lista_espera` | 1 beleza, 1 saúde | 2 / 2 | `entrar_lista_de_espera` |

## Avaliação com modelos reais (pendente)

> Preencher após executar com as chaves reais fora do repositório (nunca gravar chaves no git nem copiar textos de clientes reais):

```sh
# Exemplo com roteamento separado (sem valores reais aqui; usar variáveis do cofre/ambiente):
LLM_PRIMARY_BASE_URL=... \
LLM_PRIMARY_API_KEY=... \
LLM_PRIMARY_MODEL=... \
LLM_FALLBACK_BASE_URL=... \
LLM_FALLBACK_API_KEY=... \
LLM_FALLBACK_MODEL=... \
LLM_HEALTH_PRIMARY_BASE_URL=... \
LLM_HEALTH_PRIMARY_API_KEY=... \
LLM_HEALTH_PRIMARY_MODEL=... \
LLM_HEALTH_FALLBACK_BASE_URL=... \
LLM_HEALTH_FALLBACK_API_KEY=... \
LLM_HEALTH_FALLBACK_MODEL=... \
pnpm eval
```

Quando `LLM_HEALTH_PRIMARY_BASE_URL` for omitido (mesmo gateway da FusAI trocando apenas o modelo), basta preencher `LLM_HEALTH_PRIMARY_MODEL` e, opcionalmente, `LLM_HEALTH_FALLBACK_MODEL`.

| Data | Modelo `default` (primário / reserva) | Modelo `health` (primário / reserva) | Acerto `default` | Acerto `health` | Total | Privacidade clínica |
|---|---|---|---:|---:|---:|---:|
| _Pendente_ | — | — | — | — | — | — |
