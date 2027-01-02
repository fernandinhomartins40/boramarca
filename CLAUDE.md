# Bora Marca: contexto para o Claude Code

Assistente de agenda para profissionais de hora marcada (beleza, saúde, bem-estar, aulas). A IA atende os clientes no
WhatsApp do profissional, responde o simples e pergunta ao profissional o que depende dele. Visão geral em `README.md`;
decisões em `docs/01-analise.md`; cobrança em `docs/COBRANCA.md`; operação em `docs/OPERACAO.md`.

## Aviso

**Todo push na `main` faz deploy em produção.** Trabalhe sempre na `main`; não crie branch nem PR. Commit e push na
`main` só depois do portão de qualidade verde. Commit só de documentação leva `[skip ci]` na mensagem.

## Stack

Monorepo pnpm 10, Node 24+, TypeScript 6.

- `apps/api`: Fastify + Drizzle (Postgres) + Redis/BullMQ. Único dono do banco e das regras.
- `apps/web`: Next.js 16 (App Router) + Tailwind 4; site em `app/(site)`, painel em `app/painel`. Ler `apps/web/AGENTS.md`.
- `apps/mobile`: Expo SDK 58 (dev build) + expo-router, Android e iOS.
- `apps/motor`: motor do WhatsApp (Rust, um processo por número) e o serviço Node que o supervisiona. Imagem própria:
  mudar esta pasta reinicia as conexões no deploy. Ler `apps/motor/README.md`.
- `packages/shared`: contratos Zod, rotas, eventos, ferramentas da IA, cobrança e tokens visuais (`src/theme.ts`).
- `packages/whatsapp`: gateway (motor próprio / falso) e guarda de envio.
- `packages/ia`: cliente LLM, prompts, transcrição e avaliação (`pnpm eval`).
- Pacotes internos exportam `src/index.ts` direto, sem build entre pacotes.

## Princípio da Decisão

**A IA nunca muda sozinha a agenda de outra pessoa.** Ela só entende mensagens e escreve textos, por function calling
com saída validada. Quem verifica vaga, marca e desmarca são as regras fixas do backend. Quando algo precisa da palavra
do profissional, a IA cria uma _Decisão_, respondida por notificação (Sim/Não), pelo Modo Balcão (voz) ou na aba
Decisões. A IA não pede nem registra informação clínica; para ela vai só o primeiro nome do cliente.

## Regras (de `docs/03-agentes.md` §2)

- `Bora-Marca-Kit/` e `Bora-Marca-pacote-completo/` são somente leitura.
- Tipos vêm de `packages/shared`. Acrescente schemas no arquivo do domínio; não altere nem remova o que já existe sem
  necessidade.
- Identidade visual: só os tokens de `packages/shared/src/theme.ts` e os arquivos do kit. Nenhuma cor, fonte ou logo
  inventada. Quem faz tela compara com a referência do kit.
- Consulte a documentação oficial atual (Meta, Expo, EAS, provedores de IA, lojas) antes de codificar contra
  ela. Não confie na memória para versões, rotas, modelos ou exigências de loja.
- Testes usam as implementações falsas: nenhum teste depende de chave, internet ou aparelho.
- Sem segredo no repositório. Variáveis novas entram no `.env.example` do pacote, com comentário e sem valor real.
- O que depender de conta, chave, aparelho ou aprovação externa vira pendência documentada (`docs/PENDENCIAS-HUMANAS.md`).
- Código e banco em inglês; textos de interface, mensagens e nomes das ferramentas da IA em português do Brasil.
- Dinheiro sempre em centavos inteiros.

## Portão de qualidade

```sh
pnpm typecheck && pnpm lint && pnpm test && pnpm build
```

Pronto significa executado: rode o portão antes do commit. Os testes da API precisam da infra local
(`pnpm dev:infra`).
