# ADR — sinal por Pix para reservar horário (T5 / B-12)

**Estado: pendente de aprovação do Charles.**

Data: 13/12/2026. Este ADR não autoriza implementar cobrança de sinal.

## Contexto

O sinal pertence ao profissional que presta o serviço. A assinatura do Bora Marca
é outra cobrança: a conta Asaas atual é compartilhada com outro produto, conforme
`COBRANCA.md`. Não se deve presumir que essa conta possa receber dinheiro dos
clientes dos profissionais, nem reutilizar suas credenciais para esse fim.

Há duas alternativas a validar comercial e juridicamente. A tabela compara
desenhos possíveis; não confirma habilitação, taxas ou condições de um provedor.

| Aspecto | Subconta Asaas de cada profissional | Provedor contratado pelo próprio profissional |
|---|---|---|
| Destino do dinheiro | Conta de pagamento individual do profissional, após cadastro e aprovação pelo provedor | Conta do profissional no provedor escolhido |
| Custódia | Pelo provedor, sob o contrato aprovado para a subconta; Bora Marca não deve receber em sua conta operacional | Pelo provedor contratado pelo profissional; Bora Marca atua como integração autorizada |
| Cadastro | Fluxo de abertura, identificação e análise de cada profissional; validar responsabilidades e autorização da plataforma | Profissional abre sua conta e autoriza a integração; validar meios de autorização disponíveis |
| Taxas | Confirmar Pix recebido, subconta, transferência, saque e devolução, inclusive eventual split | Confirmar tabela do contrato de cada profissional e limitações da integração |
| Credenciais | Isoladas por subconta, com armazenamento seguro e revogação | Autorização isolada por conta, com armazenamento seguro e revogação |
| Devolução | Solicitada no contexto da subconta e conciliada pelo identificador original do pagamento | Solicitada pela integração autorizada ou executada pelo profissional; conciliar resultado |
| Operação | Integração única, com responsabilidade adicional pelo onboarding e suporte financeiro | Menor dependência de uma plataforma financeira única, mas mais provedores e falhas a suportar |

Nenhum valor de tarifa é fixado neste ADR. Antes da escolha, obter proposta e
documentação oficiais vigentes, confirmar quem paga cada tarifa e se uma devolução
restitui as tarifas. O termo “sinal” não define sozinho regras legais de retenção.

## Proposta para avaliação

Priorizar dinheiro diretamente na conta do profissional. Avaliar primeiro uma
integração com o provedor do próprio profissional, limitada inicialmente a um
provedor aprovado. Se o onboarding inviabilizar essa opção, avaliar subcontas
Asaas com contrato e responsabilidades formalmente definidos. **Nenhuma opção
está escolhida até a aprovação do Charles.** Não criar carteira ou saldo interno
do Bora Marca para receber dinheiro dos clientes finais.

## Comportamento proposto após aprovação

- Sinal opcional por serviço, em centavos inteiros; o preço total e o valor do
  sinal são exibidos antes de qualquer autorização de pagamento.
- Reserva pendente com prazo de expiração configurável. A retenção temporária
  de uma vaga precisa usar as mesmas regras de sobreposição da agenda.
- Horário só confirmado após confirmação confiável do provedor, com validação
  de conta, cobrança, valor, moeda e vínculo com a reserva. Retorno do navegador
  ou imagem de comprovante não confirma pagamento.
- Webhooks autenticados e idempotentes; conciliação recupera eventos perdidos.
  Eventos repetidos ou fora de ordem não recriam reservas ou devoluções.
- Reserva expirada libera a vaga. Pagamento recebido depois da expiração,
  indisponibilidade da vaga e valor divergente viram tratamento explícito com
  aprovação humana; não ocupam a agenda de outra pessoa automaticamente.
- Guardar a versão da política exibida e aceita na reserva. Cancelamento,
  falta, prazo e eventual devolução seguem essa versão, após revisão jurídica.
- Registrar solicitação e conclusão de devolução separadamente. Falha ou
  insuficiência de saldo não pode ser apresentada ao cliente como devolução
  concluída. Valores devolvidos não ultrapassam o valor efetivamente recebido.
- Remarcação, cancelamento pelo profissional e pagamento parcial precisam de
  regras aprovadas; nenhuma retenção financeira será inferida pela IA.
- Não armazenar dados bancários, documentos de identificação ou chaves de API
  em texto aberto. Segredos não entram no repositório ou nos logs.

## Validação futura com provedor falso

Após aprovação, criar interface de pagamento com implementação falsa. Cobrir:
pagamento confirmado; pendência; expiração; duas reservas da mesma vaga;
webhook inválido, repetido ou fora de ordem; valor/conta divergente; pagamento
após expiração; devolução integral/parcial, repetida ou recusada; indisponibilidade
e conciliação. Nenhum teste usará chave, dinheiro real, internet ou aparelho.

## Aprovações necessárias

Charles deve aprovar: alternativa e provedor inicial; titularidade e destino do
dinheiro; responsabilidades de cadastro e suporte; quem paga tarifas; prazo da
reserva; sinal por serviço; tratamento de pagamento tardio e falha de devolução.
Jurídico deve revisar informação ao cliente, retenção, cancelamento, falta e
devolução. O profissional deve poder compreender e configurar sua política.

Registrar a aprovação neste ADR com data e decisões concretas antes de abrir a
implementação. Até lá, não há migração, endpoint, geração de Pix, QR Code ou
reserva financeira implementados por esta tarefa.
