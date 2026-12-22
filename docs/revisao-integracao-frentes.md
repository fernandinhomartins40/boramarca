# Revisão da integração entre frentes — Fuseco

Data: 13/12/2026. Revisão de WhatsApp, painel web, site público e firmware ESP32, incluindo as entregas locais relevantes. Esta tarefa produz diagnóstico e sugestões; não altera implementação, testes da API, cópias de trabalho ou deploy.

## Bases e método

| Material | Base examinada | Observação |
|---|---|---|
| API, WhatsApp, painel, cadastro público e firmware | `C:\FuseDev\boramarca`, HEAD `bbfdd33` | Árvore com alterações locais; o Claude está trabalhando em paralelo. Não equivale a uma revisão de commit limpo. |
| T4, agendamento público por slug | `C:\FuseDev\boramarca-codex`, HEAD `f71738f` | Inclui a implementação do commit `951e2e0`; ainda fora da main examinada. |
| T6, relatório semanal de valor | `C:\FuseDev\boramarca-antigravity`, HEAD `f41d659` + alterações locais | A funcionalidade está no diretório de trabalho, ainda fora da main examinada. |
| Folgas na agenda mobile | Worktree atual, HEAD `6af448a` + alterações locais | Entrega anterior do Codex. Considerada na análise de sobreposições, sem consolidação. |

Foram rastreados contratos compartilhados, handlers HTTP, hooks da agenda, fila de saída, consumidores web e protocolo do firmware. Quatro cenários foram executados em Node, transpilando as funções TypeScript reais e substituindo banco, Redis e serviços por implementações falsas em memória. Não foram executados os testes da API, o portão completo, serviços reais ou firmware em placa. As reproduções isoladas comprovam os comportamentos indicados, não substituem testes de integração completos.

Prioridades: **alta** para perda de solicitação/resultado ou interrupção do fluxo principal; **média** para inconsistência, recuperação manual ou informação incorreta. Os caminhos relativos abaixo apontam para a pasta principal, salvo indicação de T4/T6.

## Problemas encontrados

### I-01 — Alta: anúncio é consumido antes de chegar ao alto-falante

**Frentes:** WhatsApp/Decisões → API → firmware.

**Evidência:** `apps/api/src/modules/assistant/index.ts:195` grava `assistant:said` com `NX` e TTL de dois dias durante a consulta de próximo anúncio. O firmware ainda precisa receber esse JSON, pedir `/assistant/speech` e reproduzir o áudio (`firmware/assistente/src/main.cpp:283`). Não existe confirmação de reprodução. `say()` também considera sucesso apenas pelo HTTP 200, sem receber sucesso/falha de `playWavStream()`.

**Cenário:** a decisão chega, o primeiro poll a consome e o TTS falha, a resposta se perde ou o áudio chega truncado. Os próximos polls omitem a decisão, embora ela continue pendente no backend. App e painel continuam disponíveis, mas o atendimento por voz perde o aviso.

**Reprodução executada:** primeiro `nextFor()` retornou `decision`; sem simular reprodução ou confirmação, o segundo retornou `none`.

**Correção sugerida:** separar reserva temporária de entrega confirmada. Retornar o identificador do anúncio, confirmar após reprodução bem-sucedida e liberar a reserva para nova tentativa em falhas. O player precisa informar o resultado ao chamador. Revalidar se a decisão ainda está pendente antes de repetir.

**Aceite:** perda do JSON, TTS 503 e WAV truncado permitem recuperação; reprodução confirmada não provoca repetição indevida.

### I-02 — Alta: prazo da voz não cobre o fluxo, e falha de TTS esconde ação concluída

**Frentes:** firmware → transcrição → Decisões/agenda/WhatsApp → TTS.

**Evidência:** `firmware/assistente/src/main.cpp:43` configura timeout de 30 segundos. O transcritor permite 30 segundos e uma nova tentativa (`packages/ia/src/transcriber.ts:31`). O handler executa transcrição, comando e TTS em sequência (`apps/api/src/modules/assistant/index.ts:275`, `:281`, `:298`); o TTS admite mais 20 segundos. Além disso, o `AbortSignal` passado a `voice.command()` não alcança o ramo de resposta a uma decisão (`apps/api/src/modules/voice/service.ts:62`), que chama diretamente `decisions.answer()`.

**Cenário:** uma resposta válida pode exceder o prazo do aparelho. Se a decisão já foi resolvida e o TTS falha, o backend devolve erro de voz depois de efetivar a ação; o profissional não recebe a confirmação. Uma repetição encontra a decisão já resolvida. Isso não comprova duplicação de agendamento: há controle de resolução no backend, mas falta recuperação do resultado.

**Correção sugerida:** definir orçamento total compatível entre aparelho e backend e propagá-lo às dependências. Separar o resultado durável do comando da geração de áudio, permitindo recuperar a confirmação por identificador mesmo após timeout ou falha do TTS.

**Aceite:** testes com transcrição lenta, interpretação lenta e TTS indisponível preservam um resultado consultável e inequívoco; o profissional consegue saber se a ação ocorreu.

### I-03 — Alta: cadastro no site pula a configuração inicial no primeiro acesso pelo app

**Frentes:** site público → API de cadastro/login → app → painel/agenda pública.

**Evidência:** `apps/api/src/modules/signup/index.ts:190` cria salão e profissional, sem criar serviços ou expediente, e retorna `isNewUser: true` em `:222`. O site grava a sessão e abre `/painel` (`apps/web/components/site/SignupFlow.tsx:85`). Posteriormente, `loginProvenPhone()` usa apenas a existência do profissional para calcular `isNewUser` (`apps/api/src/modules/auth/login.ts:79`). O app decide abrir o onboarding por esse booleano (`apps/mobile/src/features/auth/session.ts:41`, `useAuthGuard.ts:9`). O painel informa que os serviços são gerenciados pelo app (`TeamPage.tsx`), mas não encaminha essa configuração inicial.

**Cenário:** cadastrar pelo site e entrar no app com o mesmo telefone abre a agenda sem passar pela configuração de serviços/horários. A pessoa precisa descobrir os ajustes manualmente; a futura agenda pública pode ficar sem catálogo ou vagas.

**Reprodução executada:** `loginProvenPhone()` recebeu um profissional existente, como o criado pelo site, e retornou `isNewUser: false`, sem consultar serviços ou expediente.

**Correção sugerida:** representar configuração inicial pendente independentemente de “conta acabou de ser criada”. Expor esse estado no contrato da sessão/perfil, usá-lo no app e apresentar no painel os passos e o encaminhamento para completar a configuração.

**Aceite:** cadastro web → primeiro login mobile → serviços e expediente → agenda utilizável; login posterior de conta configurada não repete o onboarding.

### I-04 — Média: “Lembrete enviado” e relatório semanal contam enfileiramento como envio

**Frentes:** agenda → fila WhatsApp → histórico do app → relatório T6 no painel/app.

**Evidência:** `apps/api/src/modules/agenda/reminders.ts:69` chama `outbox.enqueue()` e já grava `reminder_sent` em `:80`, retornando `sent` em `:83`. O envio efetivo acontece depois, no worker (`apps/api/src/modules/whatsapp/send.ts:204`, `:273`). Na T6, `apps/api/src/modules/ai/weekly-summary.ts:152` conta esses eventos e a interface os apresenta como “Lembretes enviados”.

**Cenário:** com sessão desconectada, a mensagem fica retida e pode expirar ou ser bloqueada pela guarda; mesmo assim, o histórico e o indicador registram envio. O problema do histórico já existe na main; o indicador amplia o efeito na T6.

**Reprodução executada:** um outbox falso apenas aceitou o enfileiramento; a função retornou `sent` e registrou `reminder_sent`, sem confirmação de gateway.

**Correção sugerida:** distinguir solicitado, enfileirado, enviado ao provedor e bloqueado/expirado. Produzir o evento de envio após sucesso do worker, com vínculo ao agendamento e idempotência. A T6 deve contar esse resultado. Aceite do provedor não deve ser chamado de entrega ou leitura pelo cliente.

**Aceite:** mensagem retida, bloqueada ou expirada não incrementa enviados; sucesso incrementa uma única vez, inclusive com repetição do job.

### I-05 — Média: o contrato do painel descarta as folgas que a agenda respeita

**Frentes:** configuração do app → motor de agenda → API do salão → painel web.

**Evidência:** `agenda.getDay()` retorna `timeOff`, mas o handler de `GET /salon/day` só repassa profissional, expediente e agendamentos (`apps/api/src/modules/salon/index.ts:95`, `:109`). `packages/shared/src/salon-panel.ts:27` também não prevê bloqueios. A grade web desenha expediente e almoço, sem folgas (`apps/web/components/painel/AgendaPage.tsx:334`).

**Cenário:** uma folga cadastrada no app bloqueia as vagas no motor, porém aparece como região vazia da grade do painel. Arrastar um atendimento para lá pode terminar em conflito, sem que o dono tenha visto o bloqueio.

**Correção sugerida:** acrescentar os bloqueios ao contrato do salão, repassá-los do motor e representá-los nas visões Dia/Semana. Impedir alvos de arraste incompatíveis, mantendo a validação final do backend.

**Aceite:** folga parcial, dia inteiro e período com vários dias aparecem de forma consistente no app e painel; a consulta de vagas permanece coerente.

### I-06 — Média: perda da resposta de pareamento exige novo vínculo e deixa registro órfão

**Frentes:** app → API/Redis → firmware/NVS.

**Evidência:** `/assistant/pair/poll` apaga o estado do pareamento antes de enviar o token (`apps/api/src/modules/assistant/index.ts:163`). O firmware só salva o token depois de receber a resposta (`firmware/assistente/src/main.cpp:259`); ao receber 410, inicia novo pareamento (`:256`). O registro em `assistant_devices` já foi criado pelo claim do app.

**Cenário:** o app mostra o dispositivo vinculado, mas a resposta com o token se perde. O aparelho não consegue recuperar esse token e volta a falar outro código. O dispositivo anterior pode continuar listado, sem nunca se conectar.

**Correção sugerida:** tornar a recuperação do token idempotente durante uma janela curta, autenticada pelo segredo de pareamento, até confirmação do primeiro acesso do dispositivo. Limpar vínculos incompletos expirados sem interferir nos ativos.

**Aceite:** descartar a primeira resposta do poll e repetir a consulta completa o mesmo vínculo, sem duplicar registros de dispositivo.

### I-07 — Média: T4 não recupera o recibo quando a confirmação HTTP se perde

**Frentes:** site de agendamento → desafio SMS → agenda regular → recibo.

**Onde:** somente na entrega T4, ainda fora da main examinada.

**Evidência:** `apps/api/src/modules/public-booking/index.ts:207` efetiva a reserva; em `:216` apaga o desafio e depois retorna o recibo. Uma repetição não encontra o desafio e é rejeitada em `:184`. No site, `PublicBookingPage.tsx:53` só guarda o recibo quando recebe a resposta; o tratamento de erro em `:62` não recupera a reserva concluída.

**Cenário:** a reserva é gravada, mas a conexão cai antes de o navegador receber o recibo. Ao repetir, a pessoa recebe código inválido/vencido apesar de o horário estar reservado. Pode tentar reservar outro horário para compensar a falta de confirmação.

**Correção sugerida:** persistir o resultado da confirmação por token, com prazo definido, e devolver o mesmo recibo em repetições autenticadas do mesmo pedido. Preservar a exclusão de concorrência e não expor recibos a quem só conhece o slug ou telefone.

**Aceite:** suprimir a resposta após o commit e repetir a confirmação devolve o mesmo agendamento; concorrência continua produzindo apenas uma reserva.

### I-08 — Média: a 21ª decisão pendente pode ficar sem anúncio no ESP32

**Frentes:** Decisões geradas pelo WhatsApp → consulta do assistente → firmware.

**Evidência:** `nextFor()` busca somente as primeiras 20 decisões pendentes (`apps/api/src/modules/assistant/index.ts:198`) e só depois descarta as que constam em `assistant:said`.

**Cenário:** existem 21 decisões pendentes. As primeiras 20 já foram anunciadas, mas ainda aguardam resposta. Os polls seguintes continuam lendo essas mesmas 20 e retornam `none`; a 21ª não é examinada. Isso persiste enquanto as primeiras ocuparem a janela e suas marcas estiverem válidas.

**Reprodução executada:** 21 decisões falsas, com a consulta respeitando o limite real; 20 polls retornaram decisões e o seguinte retornou `none`, ainda havendo uma decisão nunca anunciada.

**Correção sugerida:** paginar a busca até encontrar um item elegível, ou filtrar o estado de entrega antes de aplicar o limite, respeitando ordem de urgência e limite de trabalho por poll.

**Aceite:** com mais de 20 pendências, todas as elegíveis são alcançadas e a ordem não depende de resolver as primeiras para descobrir as restantes.

## Pontos conferidos sem problema novo confirmado

- Painel e firmware usam o serviço central de resposta a Decisões. O painel usa a rota de salão, que encontra o profissional dentro do salão do dono, e o firmware usa o profissional do token do dispositivo.
- A reserva pública T4 usa o motor regular de agenda. A T4 já altera o hook de notificações para aceitar ator `client`; a condição antiga da main, isoladamente, não deve ser reportada como defeito da entrega T4.
- SMS de reserva pública não equivale a consentimento de WhatsApp. A documentação da T4 reconhece que o recibo é exibido no navegador e que o envio de WhatsApp depende da guarda. Não foi sugerido contornar essa guarda.
- Opt-out está em alteração pelo Claude durante esta revisão. Não foram alterados esses arquivos nem formulados achados baseados numa versão intermediária do contrato.

## Dependências e próximos passos

1. Priorizar I-01, I-02 e I-03 antes de tratar a integração como pronta para uso completo.
2. Tratar I-04 com quem mantém o worker WhatsApp e a T6; alinhar contrato, evento e rótulo do indicador numa única entrega.
3. Tratar I-05 com alteração coordenada de contrato/API e consumidor web. A correção mobile de folgas não resolve essa omissão do painel.
4. Corrigir I-06/I-08 junto com o protocolo de anúncios; o teste atual de assistente verifica o fluxo feliz, mas usa WAV fictício e não exercita o player do firmware.
5. Incluir I-07 no fechamento da T4. O provedor real de SMS continua sendo uma dependência humana já documentada, distinta desse defeito de recuperação.
6. Na consolidação pelo dono, preservar tanto as folgas quanto a T6 em `src/data/agenda.ts`, `AgendaScreen.tsx` e seus testes; não substituir arquivos completos de uma frente pelos da outra. T4 também muda o hook de `plugins/messaging.ts`, que está sendo trabalhado pelo Claude.
7. Depois da consolidação e das correções, executar cenários completos de reserva pública → painel/app; WhatsApp → Decisão → ESP32 → agenda → resposta; e lembrete → worker → indicador semanal. Registrar a versão exata testada.

Não houve integração de cópias, alteração de runtime, commit, push ou comando em produção nesta tarefa. Os cenários com Wi-Fi real, reprodução de áudio, SMS e evolução da sessão WhatsApp permanecem como validação de integração a executar após as correções; isso não impede concluir o presente relatório de revisão.
