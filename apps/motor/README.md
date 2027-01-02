# @boramarca/motor

O motor do WhatsApp do Bora Marca: mantém os números dos profissionais conectados, como um aparelho
conectado (igual ao WhatsApp Web). É o mesmo motor do painel do Fuse Control, copiado para cá.

São duas peças:

- `motor/` (Rust): um processo por número. Fala o protocolo do WhatsApp com a biblioteca
  [whatsapp-rust](https://github.com/oxidezap/whatsapp-rust) (licença MIT, revisão fixa no
  `Cargo.toml`) e conversa por linhas JSON na entrada e na saída padrão.
- `src/` (Node, sem dependências): serviço HTTP interno que liga, religa e desliga os processos e entrega
  as mensagens à API pelo webhook. O Node roda o TypeScript direto, sem compilar.

Não é a API oficial do WhatsApp: existe risco de bloqueio do número, e a tela de conexão avisa. Quem
protege o número é a guarda de envio de `packages/whatsapp`; este serviço só transporta.

## Rodar

Sem este serviço, a API simula o WhatsApp fora de produção. Para usar um número de verdade (chip
secundário, nunca o de um cliente), com o Rust instalado:

```sh
cp apps/motor/.env.example apps/motor/.env    # mesmas chaves em apps/api/.env
pnpm --filter @boramarca/motor motor:build    # só na primeira vez ou quando motor/ mudar; demora
pnpm --filter @boramarca/motor dev            # http://127.0.0.1:8086
```

Testes (motor falso, sem internet): `pnpm --filter @boramarca/motor test`.

## Rotas

Todas pedem `Authorization: Bearer <MOTOR_API_KEY>`, menos `/health`. Nunca exponha este serviço à
internet.

| Rota                         | O que faz                                     |
| ---------------------------- | --------------------------------------------- |
| `GET /health`                | o serviço está de pé                          |
| `POST /sessions/:id`         | cria ou liga a sessão                         |
| `GET /sessions/:id`          | situação da conexão                           |
| `GET /sessions/:id/qr`       | QR atual                                      |
| `POST /sessions/:id/pairing` | código para digitar no WhatsApp (`{ phone }`) |
| `POST /sessions/:id/text`    | envia texto (`{ to, text }`)                  |
| `POST /sessions/:id/typing`  | mostra "digitando..." (`{ to, ms }`)          |
| `POST /sessions/:id/logout`  | desconecta o aparelho                         |
| `DELETE /sessions/:id`       | desconecta e apaga a pasta do número          |

## O que saber

- Cada número tem uma pasta em `DATA_DIR`. Ela vale como senha: nunca copie para o git nem para logs.
- As mensagens recebidas ficam em disco até a API confirmar (por até 24 horas): reiniciar a API não
  perde mensagem.
- Ao subir, os números já pareados voltam sozinhos.
- Um envio sem confirmação em 20 s conta como enviado, para não mandar a mesma mensagem duas vezes.
- Em produção a imagem é própria (`Dockerfile`) e só muda quando esta pasta muda: deploy da API ou do
  site não derruba ninguém.
