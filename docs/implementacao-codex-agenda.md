# Agenda do app — fechamento de lacunas do plano

Data: 13/12/2026. Referência: `02-plano-de-implementacao.md`, seções 4 e 11.

## Entrega

- A linha do tempo considera as folgas recebidas na resposta de agenda. Mostra o bloqueio e o motivo usando o componente de intervalo existente, sem ação de agendamento.
- Folgas parciais e de dia inteiro retiram horários livres e cancelamentos que não podem ser reaproveitados. Atendimentos previamente marcados continuam visíveis.
- O card Agora informa a folga em andamento e limita a indicação de tempo livre ao próximo bloqueio. Dias sem expediente deixam de oferecer o atalho da lista de espera.
- O modo mock compartilha as folgas cadastradas em Meu negócio com a agenda: consulta de vagas, resumo, criação e remarcação consideram o mesmo bloqueio. Remover a folga libera os horários.
- Os intervalos são recortados pelo dia no fuso do espaço, com fim exclusivo. Isso também corrige a ocupação de atendimentos que atravessam a meia-noite.

## Cobertura

Testes em `apps/mobile/src/utils/agenda.test.ts`, `src/data/timeOff.test.ts` e `src/features/agenda/screens.test.tsx`: bloqueio parcial, dia inteiro, múltiplos dias, limites de meia-noite, manutenção de atendimentos existentes, cancelamento dentro de folga, criação/remarcação recusadas no mock, remoção do bloqueio e apresentação da agenda.

## Limites do escopo

Nenhuma alteração em opt-out do WhatsApp, segurança, testes da API ou balcao-configurar. Não houve commit, push ou deploy.

O relatório histórico `verificacao-final.md` não representa uma lista atual de tarefas: documentação de operação e pendências humanas já existem; o fuso do app já tinha sido corrigido; a seção 14 do plano registra a substituição da Alexa pelo assistente ESP32. Este trabalho fecha as lacunas de agenda descritas acima, sem declarar concluídas as verificações de loja, aparelho ou integrações reais da seção 18.

## Verificação executada

- `pnpm install --frozen-lockfile`: passou, sem alteração do lockfile.
- `pnpm typecheck`: passou na raiz.
- `pnpm lint`: passou na raiz.
- `pnpm build`: passou na raiz, incluindo o build de produção do Next.js.
- `pnpm --filter @boramarca/mobile test --runInBand --runTestsByPath src/utils/agenda.test.ts src/data/timeOff.test.ts src/features/agenda/screens.test.tsx --verbose`: 3 suítes e 30 testes passaram.
- `pnpm --filter @boramarca/mobile test --runInBand`: 26 suítes e 180 testes passaram.
- Prettier nos arquivos da entrega e `git diff --check`: passaram.

Os testes da API não foram executados. `adb devices` não encontrou aparelho ou emulador conectado; a alteração visual foi validada nos testes de componentes, sem validação nativa nesta execução.
