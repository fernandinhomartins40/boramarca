# Link público de agendamento (T4)

O dono ativa o endereço em **Painel → Equipe → Seu link de agendamento**. O slug é
único, tem de 3 a 80 caracteres e aceita letras minúsculas, números e hífens entre
palavras. Endereços das páginas do site são reservados. Campo vazio desativa o
link. Salões existentes começam com o link desativado, sem exposição automática.

O cliente abre `https://boramarca.com.br/<slug>`, escolhe profissional, serviço,
data e horário, informa nome e celular e solicita um código SMS. Ao informar o
código, confirma o telefone e autoriza a reserva. A confirmação final e o valor
aparecem na própria página. Solicitar o código não segura a vaga.

## Regras e proteção

- Catálogo público contém somente nome, fuso, profissionais que aceitaram o
  convite e serviços ativos. Telefones e dados de clientes não são expostos.
- Disponibilidade vem de `agenda.findFreeSlots`; a criação passa por `agenda.book`
  com ator `client`. Horário de trabalho, almoço, bloqueios e sobreposição têm as
  mesmas regras da agenda. A restrição de exclusão do Postgres resolve disputas.
- A reserva gera os eventos da agenda e do WebSocket usados pelo painel e app,
  além do histórico e `audit_log`. Não há alteração no caminho de IA.
- Janela pública de 90 dias. Rotas de consulta limitadas a 60 requisições/minuto
  por IP; solicitação de código a 5/minuto e confirmação a 10/minuto.
- Código aleatório de seis dígitos, válido por dez minutos, com até cinco
  tentativas. O Redis guarda o hash HMAC do código e os dados necessários para
  a reserva, com expiração. Limite adicional de um SMS/minuto por telefone,
  compartilhado entre IPs e salões. Telefone não aparece na chave do Redis.
- O desafio fica vinculado ao salão, serviço, horário e cliente. Não emite token
  de login, não usa a tabela de OTP de profissionais e não aceita alteração dos
  dados durante a confirmação. Submissões simultâneas são serializadas no Redis.
- A guarda do WhatsApp permanece intacta: o link não inventa mensagem recebida
  nem consentimento de WhatsApp para autorizar envios.
- Depois de reservar, o aviso `booking_confirmation` segue o mesmo hook e a
  mesma fila de saída usados pela agenda do profissional. A entrega pelo
  WhatsApp depende da conexão e das permissões da guarda; não é garantida para
  um cliente que nunca escreveu ao profissional. O recibo no navegador permanece
  disponível mesmo quando esse aviso não pode ser entregue.

## Integração e verificação humana

Aplicar a migração `0012_thin_red_wolf.sql` antes da nova API. Se outra tarefa
adicionar migração antes da integração, regenerar a migração sobre a main.

O SMS usa o `OtpSender` existente, com armazenamento do desafio separado do login.
**O remetente padrão de produção ainda é `unavailableOtpSender`**; configurar o
provedor real é a pendência já registrada no item 3 de
`docs/PENDENCIAS-HUMANAS.md`. Firebase usado pelo login não entrega estes códigos
da API automaticamente. Sem remetente, a solicitação falha explicitamente e
nenhuma reserva é criada. Os testes injetam `captureSender`, sem SMS ou contas
reais. O código é enviado antes da reserva; não existe SMS adicional de recibo
após a criação. O recibo é exibido no navegador.

Após a configuração humana do remetente, validar SMS e abertura do agendamento
no app em aparelho de teste. Os testes de API verificam a presença da reserva na
agenda regular e a concorrência real no banco; não substituem essa verificação
em aparelho. Não foi usado serviço real nem executado comando na VPS.
