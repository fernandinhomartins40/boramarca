# Bora Marca: plano de produto
> Gerado em 13/12/2026 a partir da auditoria FUSE e de pesquisa de mercado. Commit: 733d1a6. Para implementar com o Claude Code: comece pela seção 9.

## 1. Resumo em uma página

**O que é.** Assistente de agenda para profissionais de hora marcada (beleza, saúde, bem-estar, aulas). Uma IA atende os clientes no WhatsApp do próprio profissional, consulta a agenda e propõe horários; regras fixas no backend marcam e desmarcam. Quando a IA precisaria mexer na agenda de outra pessoa, ela cria uma "Decisão", que o profissional responde por voz (Modo Balcão), por notificação ou no app (`docs/01-analise.md` §2). Há app Android e iOS, painel web do dono, site público e um assistente de voz em ESP32.

**Para quem.** Profissional autônomo ou pequeno salão que hoje responde WhatsApp entre um atendimento e outro, com as mãos ocupadas.

**Por que alguém pagaria.** Porque perde cliente quando demora a responder e perde tempo confirmando horário. A Bora Marca responde na hora, no número que o cliente já conhece, e o profissional só diz "sim" ou "não" falando.

**Estado atual em uma frase.** Produto completo e publicado em boramarca.com.br (552 testes, `docs/verificacao-final.md`), com cobrança Asaas pronta, mas sem cliente pagante, com o WhatsApp real ainda não testado de ponta a ponta e com 19 pendências humanas (lojas, chaves, aparelhos, jurídico) em `docs/PENDENCIAS-HUMANAS.md`.

**Nota na matriz FUSE:** 73 (operacional, classe C). Testes 15/18, arquitetura e docs 12/12, produto SaaS 4/12, completude 6/15.

**Recomendação: levar ao mercado, com um ajuste de posicionamento e de risco.** O produto tem um diferencial real (IA no WhatsApp com aprovação por voz), mas depende de uma conexão não oficial de WhatsApp (Evolution API), que pode banir números de clientes. Antes de escalar, oferecer o caminho oficial (WhatsApp Cloud API) e fechar dois itens que o mercado considera básicos: link público de agendamento e sinal por Pix contra falta.

**Três próximos passos.**
1. Teste real de ponta a ponta com chip secundário (pendência 8) e cobrança real no Asaas (pendência 19); publicar o patch de backup externo e logs do piloto.
2. Beta pago com 10 profissionais de uma mesma cidade, medindo mensagens respondidas pela IA e faltas evitadas.
3. Implementar o adaptador WhatsApp Cloud API ao lado da Evolution, com escolha por conta.

## 2. Nome, marca e domínio

- **Domínio:** `boramarca.com.br`, `www` e `api.boramarca.com.br`, na VPS-A 72.60.10.108 (mapa DNS da FUSE e `docs/PENDENCIAS-HUMANAS.md` item 1). O app cita `api-homolog.boramarca.com.br` (`apps/mobile/README.md`, `apps/mobile/store/PUBLICAR.md`), que não existe no DNS.
- **Nome:** fica Bora Marca.
- **O nome combina?** Sim. "Bora marcar" é como o cliente fala no WhatsApp, é informal e brasileiro, e o kit de marca já existe (`Bora-Marca-Kit/`, paleta violeta e lima). Ponto de atenção: "marca" também significa marca registrada e logotipo, então buscas como "bora marca" podem misturar com serviços de registro de marca e design (inferido). Isso pesa pouco porque o canal principal não é busca orgânica genérica, mas convém usar sempre o complemento "agenda" ou "atendimento" em anúncios e títulos.
- **Pendências:** registro no INPI (`docs/01-analise.md`, fora do escopo de software) e perfis nas redes.

## 3. O que o produto faz hoje

Stack: pnpm, Fastify + Drizzle + PostgreSQL, Redis + BullMQ, Next.js 16 (site e painel), Expo (app), `packages/ia`, `packages/whatsapp`, firmware ESP32-S3.

| Módulo | O que faz | Evidência |
|---|---|---|
| WhatsApp | Conexão por QR ou código de pareamento via Evolution API, webhook, fila de saída, guarda de envio | `packages/whatsapp/src/{evolution-gateway,evolution-webhook,outbox,guard,sender}.ts`; `apps/api/src/modules/whatsapp` |
| IA | Entende mensagens e redige respostas; não decide a agenda; modelo primário e reserva pela FusAI | `packages/ia`; `apps/api/src/modules/ai`, `assistant`; `docs/PENDENCIAS-HUMANAS.md` item 2 |
| Agenda | Vagas, marcação, remarcação, lembretes | `apps/api/src/modules/agenda` (inclui `reminders.ts`) |
| Decisões | Pedidos que exigem o profissional, com prazo e resposta neutra ao cliente quando vence | `apps/api/src/modules/decisions`; aba `apps/mobile/app/(tabs)/decisoes.tsx` |
| Lista de espera | Oferta automática de vaga que abriu | `apps/api/src/modules/waitlist` |
| Clientes e conversas | Cadastro de clientes e histórico | `apps/api/src/modules/{clients,conversations}`; abas do app |
| Catálogo e equipe | Serviços, preços, profissionais | `apps/api/src/modules/{catalog,salon}`; `apps/web/app/painel/equipe` |
| Voz | Modo Balcão no celular, transcrição (whisper) e voz (piper) no próprio servidor | `apps/api/src/modules/voice`; `docs/PENDENCIAS-HUMANAS.md` item 2 |
| Assistente físico | Firmware ESP32-S3 | `firmware/assistente`; `apps/api/src/modules/devices` |
| Cadastro e login | Cadastro grátis, login por SMS (Firebase) | `apps/api/src/modules/{signup,auth}`; `apps/web/app/(site)/cadastro` |
| Cobrança | Essencial R$ 49, Mãos Livres R$ 79, Salão R$ 99 por profissional; anual paga 10 meses; 14 dias sem cartão; Pix, boleto ou cartão pelo Asaas; uma regra só (`automationAllowed()`) desliga a IA quando expira | `packages/shared/src/billing.ts`; `docs/COBRANCA.md`; `apps/web/app/painel/plano` |
| Painel web | Clientes, equipe, plano, resultados | `apps/web/app/painel/*` |
| Site | Landing, cadastro, contato, termos, privacidade, exclusão de conta | `apps/web/app/(site)/*` |
| Integração FUSE | Conector Fuse Admin v1 | `apps/api/src/modules/fuse-admin` |
| Operação | CI, deploy GHCR para VPS, builds nativos | `.github/workflows`; `docs/OPERACAO.md` |

Qualidade: 552 testes sem falha no clone limpo (`docs/verificacao-final.md`); revisão de segurança em `docs/revisao-seguranca.md`; contagem minha de 62 arquivos `*.test.ts` fora de `node_modules`.

## 4. O que falta ou está quebrado

| Item | Evidência | Gravidade |
|---|---|---|
| WhatsApp real nunca testado de ponta a ponta | `docs/PENDENCIAS-HUMANAS.md` item 8 | P0 |
| Dependência de conexão não oficial (Evolution API): risco de banimento do número do cliente | `docs/01-analise.md` §2 ("conexão não oficial") | P0 (risco de negócio) |
| Cobrança nunca testada com dinheiro real | Pendência 19 | P1 |
| Backup externo e logs de 30 dias: patch pronto no piloto, sem push | Registro do piloto §2 | P1 |
| Avaliação da IA (`pnpm eval`, meta 80%) não rodada; modelo fora da China para contas de saúde não avaliado | Pendência 2 | P1 |
| Revisão jurídica, encarregado (DPO) e e-mail de suporte | Pendência 9 | P1 |
| Lojas: push FCM e APNs, conta de revisão, capturas, vídeo do microfone, builds e formulários | Pendências 5, 6, 13, 14, 15 | P1 |
| Sem link público de agendamento (o cliente só marca pelo WhatsApp) | Nenhuma rota pública de agenda em `apps/web/app` | P1 |
| Sem sinal ou pagamento antecipado por Pix contra falta | Nenhuma cobrança ao cliente final no código (busca minha) | P1 |
| Sem 2FA no painel (o dono entra por SMS) | Matriz: `totp_2fa=0` | P2 |
| Homologação citada e inexistente | `apps/mobile/README.md` | P2 |
| Preços não aparecem na landing (inferido pela busca por "R$" em `apps/web/app/(site)/page.tsx`) | busca no código | P2 |
| Sem rollback automático no deploy | Matriz, ci_cd | P2 |
| Sem integração com Google Agenda | busca no código | P2 |
| Plano Premium sem preço ("fale conosco") | `packages/shared/src/billing.ts` | P3 |
| Repositório público (`fernandinhomartins40/boramarca`): código e docs expostos | Ficha do inventário | P2 (decisão) |

## 5. Pesquisa de mercado

### 5.1 Público e problema
- Cerca de 236 mil negócios de beleza foram abertos no Brasil em 2025, 646 por dia, alta de 18,5%, e 94% deles são MEI ([Agência Sebrae](https://agenciasebrae.com.br/cultura-empreendedora/a-cada-hora-27-negocios-de-beleza-sao-abertos-no-pais-crescimento-foi-de-185-em-2025/)). É um público grande, pulverizado, que trabalha sozinho e vive no WhatsApp.
- **Problema:** responder clientes no meio do atendimento, faltas sem aviso, buracos na agenda, confirmações manuais.
- **Regra da Meta:** desde 15/01/2026 o WhatsApp Business API proíbe chatbots de IA de propósito geral, com exceção para o Brasil depois de decisão do CADE; bots de atendimento ao cliente seguem permitidos ([Exame, 15/01/2026](https://exame.com/tecnologia/whatsapp-volta-atras-e-deixa-que-empresas-brasileiras-usem-ias-para-atender-clientes/)). Um assistente de agenda é atendimento, então se enquadra no uso permitido (inferido).
- **Custo do caminho oficial:** desde 01/10/2026 a Meta cobra por mensagem de serviço, com 1.000 mensagens de serviço grátis por número por mês; a estimativa para utilidade e autenticação no Brasil é de cerca de US$ 0,0068 por mensagem ([Meta, preços](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing); [Meta, mudanças](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing/non-template-messages/)). Para um profissional pequeno, o volume mensal tende a ficar perto da faixa grátis (inferido).

### 5.2 Concorrentes
Preços vistos em 12 e 13/12/2026.

| Nome | País | O que faz | Preço público | Ponto forte | Ponto fraco | Fonte |
|---|---|---|---|---|---|---|
| Trinks | BR | Agenda online, gestão de salão | R$ 38/mês no anual ou R$ 55 mensal (1 a 2 profissionais); WhatsApp e nota fiscal à parte | Marca forte no setor | WhatsApp é extra, não é IA | [Hackceleration](https://hackceleration.com/pt/labs/melhor/agenda-online-para-salao-de-beleza/) |
| Gendo | BR | Agenda online | R$ 49,98 (1 profissional), R$ 99,86 (1 a 2) e R$ 178,43 (3 a 6) por mês | Planos por tamanho de equipe | Sem IA no WhatsApp citada na fonte | idem |
| Belasis | BR | Gestão de salão | R$ 99 e R$ 189 por mês | Gestão completa | Mais caro para autônomo | idem |
| Booksy | PL/EUA | Agenda e marketplace | R$ 99,99/mês + R$ 20 por agenda extra; 7 dias grátis | Marketplace traz cliente novo | Preço alto para MEI | [Booksy](https://biz.booksy.com/pt-br/pricing) |
| Avec | BR | Gestão de salão | R$ 88,90 (anual) a R$ 99,90 (mensal) por mês, 1 a 2 profissionais; integração com WhatsApp cobrada à parte | Foco em salão | WhatsApp é extra | [Hackceleration](https://hackceleration.com/pt/labs/melhor/agenda-online-para-salao-de-beleza/) |
| Fresha | Reino Unido | Agenda e pagamentos | US$ 19,95/mês ou US$ 14,95 por colaborador | Pagamento integrado | Em dólar | idem |
| InfinitePay Agendamentos | BR | Agenda grátis ligada à maquininha | Grátis | Custo zero e pagamento | Sem IA no WhatsApp | idem |
| Assistentes de IA genéricos para WhatsApp | BR | Bots de atendimento | Vi oferta de R$ 89/mês em resultado de busca, sem abrir a página; não confirmado | Simples | Não são donos da agenda | Não verificado |

### 5.3 Tamanho e tendências
- 236 mil novos negócios de beleza em 2025, 94% MEI (Sebrae, acima).
- Faixa de preço praticada para agenda com WhatsApp: de R$ 38 a R$ 189 por mês (tabela acima). A Bora Marca, de R$ 49 a R$ 99, fica no meio, com IA inclusa.
- **Tendências:** integração com WhatsApp vendida como extra pelos concorrentes (Trinks e Avec, segundo a fonte da tabela); a Meta começou a cobrar mensagem de serviço em 01/10/2026, o que encarece soluções oficiais de alto volume; pagamentos integrados à agenda (InfinitePay, Fresha) puxam o mercado para o "agenda e sinal".

### 5.4 O que faz o cliente pagar e o que reclama dos concorrentes
- **Paga por:** não perder cliente por demora, menos faltas, agenda cheia, tempo livre.
- **Reclama de (inferido a partir das tabelas de preço e de recursos):** WhatsApp e nota fiscal como extras que encarecem; ferramentas pensadas para salão grande; robôs que respondem errado. Não consegui abrir páginas do Reclame Aqui nesta pesquisa, então não há citação direta de reclamações.

### 5.5 Diferencial possível
1. **IA que responde no número do próprio profissional e nunca marca sozinha o que não deve** (princípio da Decisão).
2. **Mãos livres:** aprovar por voz, com o celular no balcão ou o aparelho ESP32. Nenhum concorrente da tabela oferece isso.
3. **Tudo incluso:** IA, lembrete e lista de espera no preço, sem franquia de mensagens (enquanto a Evolution for o canal).
4. **Saúde com cuidado:** em contas de saúde a IA trata só de horário, serviço, preço e endereço (FAQ da landing).

## 6. Proposta de produto

**Posicionamento em uma frase.** "A Bora Marca atende seus clientes no seu WhatsApp e marca na sua agenda enquanto você trabalha; você só diz sim ou não."

**Cliente ideal.** Profissional autônomo de beleza ou estética com 20 a 80 atendimentos por semana, que usa o WhatsApp do próprio celular e perde mensagens durante o atendimento. Depois, salões de 2 a 6 profissionais.

**Proposta de valor.** Resposta imediata 24 horas; menos faltas com lembrete e lista de espera; aprovação por voz; tudo no número que o cliente já usa.

**Planos e preços.** Manter a tabela do código, com dois ajustes de comunicação e um novo item:

| Plano | Preço | Lógica |
|---|---|---|
| Essencial | R$ 49/mês | Mesmo patamar do Gendo de entrada (R$ 49,98), com IA inclusa |
| Mãos Livres | R$ 79/mês | Inclui o Modo Balcão; abaixo do Booksy (R$ 99,99) |
| Salão | R$ 99 por profissional/mês | Para equipes |
| Anual | Paga 10, leva 12 | Já no código |
| Canal oficial (novo, sugestão) | Sem acréscimo até a faixa grátis da Meta; acima disso, repasse do custo por mensagem | Transparência e segurança do número |
| Kit Balcão (hardware) | Preço a definir pelo Charles | Citado em `docs/01-analise.md`; não há preço no código |

Publicar os preços na landing (hoje não aparecem). Teste de 14 dias sem cartão continua.

**Canais.** Demonstração em vídeo curto ("a IA marcou enquanto eu fazia a unha"); parcerias com distribuidoras de produtos de beleza e escolas de cursos; indicação entre profissionais; anúncios clique-para-WhatsApp (que também abrem janela grátis de 72 horas na Meta, ver fonte de preços); grupos locais.

**Funil.** Vídeo ou indicação → landing com preço → cadastro grátis por SMS → conectar WhatsApp (QR ou oficial) → cadastrar serviços em 5 minutos → primeira conversa atendida pela IA → Decisão por voz → assinatura no painel no fim do teste.

## 7. Inventário completo de melhorias

| ID | Área | Melhoria | Por que importa | Prior. | Esf. | Critério de pronto |
|---|---|---|---|---|---|---|
| B-01 | qualidade | Teste real de ponta a ponta do WhatsApp com chip secundário | Núcleo nunca provado | P0 | P | Roteiro registrado: receber, responder, marcar, Decisão, lembrete |
| B-02 | produto | Adaptador WhatsApp Cloud API (oficial) ao lado da Evolution, escolha por conta | Risco de banimento | P0 | G | Conta oficial envia e recebe; testes com gateway falso |
| B-03 | produto | Templates aprovados na Meta para lembrete e confirmação | Exigência do canal oficial fora da janela de 24 h | P1 | M | Templates registrados e usados nos lembretes |
| B-04 | produto | Medidor de mensagens por conta (para a cobrança do canal oficial) | Custo variável da Meta desde 01/10/2026 | P1 | M | Painel mostra mensagens do mês e custo estimado |
| B-05 | segurança | Boas práticas anti-banimento na Evolution (limite de envio, sem disparo em massa, aviso ao cliente) | Proteger o número do profissional | P0 | M | Limites configurados e testados; aviso no onboarding |
| B-06 | infraestrutura | Publicar o patch de backup cifrado externo e logs de 30 dias | Promessa da política de privacidade | P1 | P | Restore testado; cron instalado |
| B-07 | vendas/cobrança | Cobrança real no Asaas com valor mínimo | Receita | P1 | P | Pagamento confirmado muda a assinatura para `active` |
| B-08 | qualidade | Rodar `pnpm eval` e registrar acerto da IA | Qualidade da resposta | P1 | P | 80% ou mais registrado em `docs/` |
| B-09 | LGPD | Modelo fora da China para contas de saúde (avaliar na FusAI) | Dados de saúde | P1 | M | ADR com escolha e roteamento por tipo de conta |
| B-10 | LGPD | Revisão jurídica, encarregado e e-mail de suporte | Lojas e saúde | P1 | M | Textos revisados; contatos publicados |
| B-11 | produto | Link público de agendamento (`boramarca.com.br/<slug>`) | Recurso básico do mercado | P1 | M | Cliente marca pelo link respeitando as mesmas regras da agenda |
| B-12 | vendas/cobrança | Sinal por Pix para reservar horário (opcional por serviço) | Reduz falta | P1 | G | Pix gerado, horário confirmado só após pagamento, devolução conforme regra do profissional |
| B-13 | produto | Política de falta e cancelamento configurável | Base do sinal | P2 | M | Regras exibidas ao cliente e aplicadas |
| B-14 | produto | Integração com Google Agenda (leitura e escrita) | Quem já usa não quer trocar | P2 | M | Evento criado e bloqueio importado |
| B-15 | produto | Pacotes e planos de sessões (ex.: 10 sessões de fisioterapia) | Saúde e estética | P2 | M | Pacote consome sessões e avisa saldo |
| B-16 | produto | Avaliação pós-atendimento com link para o Google | Reputação local | P2 | P | Mensagem enviada após o atendimento, opcional |
| B-17 | produto | Reativação de clientes sumidos (com consentimento) | Receita | P2 | M | Lista e mensagem sugerida que o profissional aprova |
| B-18 | produto | Relatório "o que a IA fez por você" (mensagens, marcações, faltas evitadas) | Prova de valor | P1 | M | Card semanal no app e no painel |
| B-19 | UX | Onboarding guiado de conexão do WhatsApp com teste de mensagem | Ativação | P1 | M | Taxa de conexão concluída medida |
| B-20 | UX | Importar serviços e clientes por planilha | Ativação | P2 | M | CSV com prévia |
| B-21 | UX | Modo "pausar IA" visível e fácil | Confiança | P1 | P | Um toque pausa e retoma |
| B-22 | marketing/SEO | Preços na landing | Conversão | P1 | P | Seção de planos lendo `PLAN_PRICE_CENTS` |
| B-23 | marketing/SEO | Páginas por profissão (manicure, barbeiro, fisioterapeuta, personal) | SEO e anúncio | P2 | M | 6 páginas publicadas |
| B-24 | marketing/SEO | Programa de indicação (1 mês grátis para os dois) | Canal barato | P2 | M | Código aplicado na assinatura |
| B-25 | marketing/SEO | Vídeos de demonstração reais do beta | Prova social | P2 | P | 3 vídeos com autorização |
| B-26 | onboarding | Mensagens do teste (D1, D3, D7, D12) | Conversão | P1 | P | Régua ativa |
| B-27 | suporte | Central de ajuda e canal de suporte | Suporte | P1 | P | 15 artigos e contato |
| B-28 | segurança | 2FA opcional no painel web (TOTP) | Matriz `totp_2fa=0` | P2 | M | Dono pode ativar TOTP |
| B-29 | segurança | Painel interno de operação (contas, saúde das conexões, uso de IA) | Operar o SaaS | P2 | M | Painel com status por conta |
| B-30 | segurança | Decidir se o repositório continua público | Exposição de regras e infra | P2 | P | Decisão registrada; repositório privado se for o caso |
| B-31 | infraestrutura | Ambiente de homologação (`api-homolog`) | Testar sem produção | P2 | M | DNS e deploy separado |
| B-32 | infraestrutura | Rollback automático no deploy | Matriz ci_cd | P2 | M | Saúde falha volta à imagem anterior |
| B-33 | infraestrutura | Monitor externo de API e da conexão Evolution | Alerta antes do cliente | P1 | P | Alerta em 5 min |
| B-34 | infraestrutura | Isolar a Evolution por limites de recursos na VPS compartilhada | Estabilidade | P2 | P | Limites no compose |
| B-35 | qualidade | E2E com gateway falso cobrindo Decisão vencida e lista de espera | Regressão | P2 | M | Specs verdes no CI |
| B-36 | mobile | Push FCM e APNs reais | Decisões fora do app | P1 | M | Notificação com Sim e Não em aparelho real |
| B-37 | mobile | Builds e publicação nas lojas (pendências 13 a 15) | Distribuição | P1 | M | Apps aprovados |
| B-38 | mobile | Palavra de ativação "Ei, Bora Marca" (Picovoice) | Mãos livres de verdade | P2 | M | Ativação testada em Android |
| B-39 | produto | Kit Balcão: preço, estoque e venda | Receita extra | P3 | G | Página de venda e logística definidas |
| B-40 | produto | Plano Premium com preço | Hoje "fale conosco" | P3 | P | Preço e recursos definidos |
| B-41 | LGPD | Consentimento do cliente final para mensagens automáticas e opção de sair | Exigência e reputação | P1 | P | Palavra "sair" respeitada e registrada |
| B-42 | LGPD | Exportação dos dados do profissional | Portabilidade | P2 | P | Exportação CSV |
| B-43 | produto | Multiunidade para redes pequenas | Expansão | P3 | G | Duas unidades na mesma conta |
| B-44 | produto | Nota fiscal de serviço (integração) | Pedido comum no setor (Trinks cobra à parte) | P3 | G | Emissão por integração externa |

## 8. Roteiro em fases

### Fase 0: arrumar a casa (1 semana)
- **Itens:** B-01, B-05, B-06, B-07, B-08, B-33.
- **Critério de saída:** WhatsApp e cobrança provados com dinheiro e chip reais; backup externo ativo; acerto da IA registrado.

### Fase 1: produto vendável mínimo (3 a 4 semanas)
- **Itens:** B-02, B-03, B-04, B-09, B-10, B-11, B-18, B-19, B-21, B-22, B-26, B-27, B-36, B-41.
- **Critério de saída:** canal oficial disponível; link público de agendamento; preço na landing; push real; beta com 10 profissionais pagando.

### Fase 2: lançamento (4 a 8 semanas)
- **Itens:** B-12, B-13, B-14, B-16, B-17, B-20, B-23, B-24, B-25, B-28, B-29, B-30, B-31, B-32, B-34, B-35, B-37, B-38, B-42.
- **Critério de saída:** apps nas lojas; 100 profissionais pagantes; churn mensal abaixo de 6%.

### Fase 3: crescimento
- **Itens:** B-15, B-39, B-40, B-43, B-44.
- **Critério de saída:** 1.000 profissionais pagantes; Kit Balcão à venda.

## 9. Plano de execução para o Claude Code

Regras do repositório: não há `CLAUDE.md` na raiz; valem `apps/web/AGENTS.md` e as regras de `docs/03-agentes.md` §2 (tipos em `packages/shared`, só os tokens de `packages/shared/src/theme.ts`, testes com implementações falsas e sem internet, nada de segredo no repositório, variáveis novas no `.env.example` com comentário, consultar documentação oficial atual de Evolution, Meta, Expo e lojas antes de codificar). Portão de qualidade: `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build`. O deploy roda a cada push na `main`; trabalhe em branch e PR.

### Tarefa 1: CLAUDE.md na raiz
- **Objetivo:** dar contexto estável às próximas sessões.
- **Fecha:** apoio a todas.
- **Arquivos prováveis:** `CLAUDE.md` (novo).
- **Passos:** resumir stack, princípio da Decisão, regras de `docs/03-agentes.md` §2, portão de qualidade e o aviso de que push na `main` faz deploy.
- **Critério de aceite:** arquivo curto, sem segredo, sem dados de clientes ou números de demonstração.
- **Prompt para o Claude Code:**
```
Read README.md, docs/01-analise.md, docs/03-agentes.md, docs/COBRANCA.md and apps/web/AGENTS.md. Write a concise root CLAUDE.md in Portuguese with: stack, the Decision principle (AI never changes someone else's appointment alone), rules from docs/03-agentes.md section 2, the quality gate commands, and a warning that any push to main deploys to production. Do not copy any phone number, code, key or env value. Open a PR.
```

### Tarefa 2: adaptador WhatsApp Cloud API
- **Objetivo:** canal oficial para quem não quer arriscar o número.
- **Fecha:** B-02, B-03, B-04.
- **Arquivos prováveis:** `packages/whatsapp/src/{types.ts,index.ts}`, novo `packages/whatsapp/src/cloud-gateway.ts` e `cloud-webhook.ts`, `apps/api/src/modules/whatsapp`, `packages/shared` (tipo de canal por salão), migração Drizzle.
- **Passos:** ler a interface do gateway atual; implementar envio, recebimento (verificação da assinatura do webhook) e templates; escolher o canal por salão; contar mensagens por mês.
- **Critério de aceite:** testes com gateway falso para as duas implementações; nenhum teste depende da Meta; a Evolution continua funcionando igual.
- **Como testar:** `pnpm test`; homologação com número de teste da Meta.
- **Prompt para o Claude Code:**
```
Read packages/whatsapp/src (types.ts, evolution-gateway.ts, evolution-webhook.ts, fake-gateway.ts, outbox.ts, guard.ts) and apps/api/src/modules/whatsapp. Add an official WhatsApp Cloud API gateway behind the same interface: send text and template messages, receive messages via webhook with signature verification, map statuses. Check the current official Meta docs first and do not rely on memory for endpoints or versions. Store the channel per salon (evolution or cloud) with a Drizzle migration and add a monthly message counter per salon. Env var names go to .env.example with comments, no values. Tests use fakes only. Run the full quality gate and open a PR.
```

### Tarefa 3: proteção do número na Evolution
- **Objetivo:** reduzir chance de banimento.
- **Fecha:** B-05, B-41.
- **Arquivos prováveis:** `packages/whatsapp/src/{guard.ts,sender.ts,outbox.ts}`, `apps/api/src/modules/whatsapp/inbound.ts`.
- **Passos:** limite de envios por minuto e por dia; atraso aleatório curto; só responder a quem escreveu ou a cliente com consentimento; palavra "sair" registrada; aviso no onboarding.
- **Critério de aceite:** testes cobrindo limite e "sair".
- **Prompt para o Claude Code:**
```
Harden outbound WhatsApp in packages/whatsapp (guard.ts, sender.ts, outbox.ts): per-salon rate limits per minute and per day, a small randomized delay between sends, proactive messages (reminders, waitlist offers) only to clients who have messaged before or consented, and an opt-out keyword ("sair", "parar") that is stored and respected. Add a clear warning in the onboarding screen about the unofficial connection risk, using theme tokens only. Tests with the fake gateway. Quality gate, then PR.
```

### Tarefa 4: link público de agendamento
- **Objetivo:** permitir marcar sem conversa.
- **Fecha:** B-11, B-22.
- **Arquivos prováveis:** novo `apps/web/app/(site)/[slug]/page.tsx`, `apps/api/src/modules/agenda` (rota pública), `apps/api/src/modules/salon` (slug), `packages/shared`.
- **Passos:** slug único por salão; página com serviços e horários livres; confirmação por SMS ou WhatsApp; mesmas regras de vaga do backend; rate limit; seção de preços na landing lendo `PLAN_PRICE_CENTS`.
- **Critério de aceite:** marcação pelo link aparece na agenda e no app; conflito impossível (teste de concorrência).
- **Prompt para o Claude Code:**
```
Add a public booking page at boramarca.com.br/<slug>. Add a unique slug to salons (migration), a public rate-limited API to list services and free slots and to create a booking that reuses the exact availability rules in apps/api/src/modules/agenda, with confirmation sent to the client through the existing messaging path. Include a concurrency test that two bookings cannot take the same slot. Also add a pricing section to the landing that reads PLAN_PRICE_CENTS from packages/shared. Use only theme tokens and compare with the brand kit references. Quality gate, PR.
```

### Tarefa 5: sinal por Pix
- **Objetivo:** reduzir faltas.
- **Fecha:** B-12, B-13.
- **Arquivos prováveis:** `apps/api/src/modules/agenda`, `apps/api/src/lib/asaas.ts` ou provedor separado, `packages/shared`.
- **Passos:** decidir com o Charles se o sinal entra na conta Asaas de cada profissional (subconta) ou em provedor do próprio profissional; horário pendente até o pagamento; expiração; regra de devolução.
- **Critério de aceite:** ADR aprovado antes do código; testes com provedor falso.
- **Prompt para o Claude Code:**
```
First write an ADR in docs/ comparing how to collect a Pix deposit for a booking on behalf of each professional (Asaas subaccounts vs. the professional's own provider), including who holds the money, fees and refunds; mark the decision as pending the owner's approval and stop. After approval, implement an optional per-service deposit: booking stays pending until payment, expires after a configurable time, and refund rules follow the professional's policy. Payment provider behind an interface with a fake for tests. Money in integer cents. Quality gate, PR.
```

### Tarefa 6: relatório de valor
- **Objetivo:** mostrar o que a IA fez.
- **Fecha:** B-18.
- **Arquivos prováveis:** `apps/api/src/modules/{assistant,agenda,decisions}`, `apps/web/app/painel/resultados`, `apps/mobile/app/(tabs)/index.tsx`.
- **Passos:** contar conversas atendidas, marcações feitas pela IA, Decisões, lembretes enviados, vagas preenchidas pela lista de espera; card semanal.
- **Critério de aceite:** números batem com o `audit_log` em teste.
- **Prompt para o Claude Code:**
```
Add a weekly "o que a Bora Marca fez por você" summary: conversations answered by the AI, bookings created, decisions answered, reminders sent, waitlist slots filled. Compute from existing tables and audit_log, expose one API endpoint, show it on the web panel results page and as a card on the app home tab using theme tokens. Unit tests with fixtures. Quality gate, PR.
```

### Tarefa 7: operação (backup, monitor, rollback, homologação)
- **Objetivo:** operar com segurança.
- **Fecha:** B-06, B-31, B-32, B-33, B-34.
- **Arquivos prováveis:** `infra/vps/*`, `.github/workflows/{deploy.yml,ci.yml}`, `infra/docker-compose.*.yml`.
- **Passos:** aplicar os patches do piloto (backup age e logs de 30 dias); rollback quando a saúde falhar; monitor agendado; limites de CPU e memória da Evolution; documentar o ambiente de homologação.
- **Critério de aceite:** `bash infra/vps/test/testar-scripts.sh` verde; rollback simulado.
- **Prompt para o Claude Code:**
```
Apply the FUSE pilot patches for encrypted external backup and 30-day logs (scripts under infra/vps, test with infra/vps/test/testar-scripts.sh). Then make deploy.yml roll back to the previous images when the post-deploy HTTPS check fails, add a scheduled uptime check for https://api.boramarca.com.br/health, set CPU and memory limits for the Evolution and whisper services in the compose files, and document how to create the homologation environment referenced as api-homolog in apps/mobile. Do not run anything on the VPS and do not commit keys. Quality gate, PR.
```

### Tarefa 8: avaliação da IA e roteamento para saúde
- **Objetivo:** qualidade e proteção de dados de saúde.
- **Fecha:** B-08, B-09.
- **Arquivos prováveis:** `packages/ia`, configuração de modelos.
- **Passos:** rodar `pnpm eval`; permitir modelo diferente por tipo de conta (saúde); registrar resultado.
- **Critério de aceite:** relatório da avaliação em `docs/`; roteamento testado.
- **Prompt para o Claude Code:**
```
Read packages/ia and its eval setup. Add per-account-type model routing so health accounts can use a different model configured by env var names (no values), keeping primary and fallback. Run the eval with fakes where needed and write the results to docs/avaliacao-ia.md with the date. Do not log message contents. Quality gate, PR.
```

## 10. Métricas de sucesso

| Métrica | Meta inicial (inferida) |
|---|---|
| Conexão de WhatsApp concluída após cadastro | > 70% |
| Mensagens respondidas pela IA sem intervenção | > 60% |
| Tempo mediano de resposta ao cliente | < 1 minuto |
| Taxa de falta dos clientes atendidos | queda medida contra o mês anterior ao uso |
| Conversão do teste para pago | > 15% |
| Churn mensal | < 6% |
| Números banidos ou desconectados por mês | 0 no canal oficial; acompanhar na Evolution |
| Acerto da IA no `pnpm eval` | 80% ou mais (meta do próprio repositório) |

## 11. Riscos, dependências e decisões do Charles

**Só o Charles pode fazer:**
1. Chip secundário e teste real do WhatsApp (pendência 8); teste real de cobrança (pendência 19).
2. Autorizar o push dos patches do piloto e instalar cron e chave age na VPS.
3. Conta Meta Business, verificação da empresa e número para o canal oficial.
4. Revisão jurídica, encarregado e e-mail de suporte (pendência 9).
5. Chaves FCM, APNs e Picovoice; aparelhos para teste; envio às lojas (pendências 5, 10 a 15).
6. Decidir se o repositório continua público.
7. Decidir o modelo do sinal por Pix (ADR da tarefa 5) e o preço do Kit Balcão.
8. INPI.

**Riscos:** banimento de números na Evolution (o mais grave); mudanças de política da Meta para IA; custo por mensagem no canal oficial; rejeição nas lojas pelo serviço de microfone em segundo plano; concorrentes grandes adicionarem IA no WhatsApp; a conta Asaas é compartilhada com outro produto (`docs/COBRANCA.md`).

## 12. Fontes
Consultadas em 12 e 13/12/2026.
- Agência Sebrae, 236 mil negócios de beleza em 2025: https://agenciasebrae.com.br/cultura-empreendedora/a-cada-hora-27-negocios-de-beleza-sao-abertos-no-pais-crescimento-foi-de-185-em-2025/
- Hackceleration, comparativo de agendas para salão (Trinks, Gendo, Belasis, Avec, Fresha, InfinitePay): https://hackceleration.com/pt/labs/melhor/agenda-online-para-salao-de-beleza/
- Booksy, preços: https://biz.booksy.com/pt-br/pricing
- Exame, regra da Meta para chatbots de IA e exceção do Brasil (15/01/2026): https://exame.com/tecnologia/whatsapp-volta-atras-e-deixa-que-empresas-brasileiras-usem-ias-para-atender-clientes/
- Meta, preços da WhatsApp Business Platform: https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing
- Meta, cobrança de mensagens de serviço a partir de 01/10/2026: https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing/non-template-messages/
- Documentos do repositório: `README.md`, `docs/01-analise.md`, `docs/03-agentes.md`, `docs/COBRANCA.md`, `docs/PENDENCIAS-HUMANAS.md`, `docs/verificacao-final.md`, `packages/shared/src/billing.ts`.
