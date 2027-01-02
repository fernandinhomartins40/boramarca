# Operação

Como rodar o Bora Marca em desenvolvimento e em produção, fazer cópia de segurança, atualizar e
agir quando algo cai. O que depende de conta, chave ou aparelho está em
[`PENDENCIAS-HUMANAS.md`](PENDENCIAS-HUMANAS.md).

## Avisos (leia antes)

- **Nunca rode `docker compose ... down -v`**, nem em desenvolvimento nem em produção. O `-v` apaga
  os volumes: banco, Redis (filas de lembretes e prazos), sessões do WhatsApp (`motor_data`) e
  certificados do Caddy. Para parar, use `down` sem `-v` (ou `pnpm down:infra`).
- **Nunca apague a conta de demonstração da Marina (`+5511900000001`)** do banco de
  desenvolvimento. O seed, os roteiros do app e do painel e as capturas contam com ela.
- **Nunca rode `pnpm db:seed` no banco de produção** (grava dados de demonstração).
- **Nunca troque `DATA_ENCRYPTION_KEY`** depois de haver tokens do Voice Monkey salvos: eles ficam
  ilegíveis.
- Não suba a infra de desenvolvimento a partir de outro clone do repositório: o compose monta
  `infra/postgres/init.sql` por caminho relativo e recriaria o contêiner do Postgres do projeto
  `boramarca` apontando para o outro clone.

## Desenvolvimento

Requisitos: Node 24+, pnpm 10 (`corepack enable`), Docker. Para o app: JDK 17 e Android SDK.

```sh
pnpm install
cp apps/api/.env.example apps/api/.env
cp apps/web/.env.example apps/web/.env.local
cp apps/mobile/.env.example apps/mobile/.env

pnpm dev:infra        # compose "boramarca": Postgres e Redis; espera ficarem saudáveis
docker compose -p boramarca ps

pnpm db:migrate       # migrações (lê apps/api/.env)
pnpm db:seed          # espaço de demonstração; login da Marina +5511900000001, código 123456

pnpm --filter @boramarca/api dev          # API em http://localhost:3333 (GET /health)
pnpm --filter @boramarca/web dev          # site e painel em http://localhost:3000 (/painel)
pnpm --filter @boramarca/mobile start     # Metro para o dev build
pnpm --filter @boramarca/mobile android   # gera e instala o dev build Android (expo run:android)

pnpm down:infra       # para a infra; os volumes ficam
```

| Serviço              | Porta no host | Observação                                                         |
| -------------------- | ------------- | ------------------------------------------------------------------ |
| Postgres 17.12       | 5440          | bancos `boramarca` e `boramarca_test`; usuário/senha `boramarca` |
| Redis 8.8.4          | 6390          | db 0 app/BullMQ, db 1 testes                                       |
| Motor do WhatsApp    | 8086          | opcional: sem ele a API simula o WhatsApp; `apps/motor/README.md` |
| API                  | 3333          | `GET /health` e `GET /v1/health`; documentação em `/v1/docs` fora de produção |
| Web                  | 3000          | site `/`, painel `/painel`                                         |
| Metro (Expo)         | 8081          | no emulador: `adb reverse tcp:8081 tcp:8081`                       |

O app usa dados de demonstração com `EXPO_PUBLIC_DATA_SOURCE=mock` e a API com `api`
(`EXPO_PUBLIC_API_URL=http://10.0.2.2:3333` no emulador Android). Detalhes do app, do dev build e do
limite de 260 caracteres do Windows: `apps/mobile/README.md`. A infra local aceita sobrescrever
usuário e senha em `infra/.env` (modelo `infra/.env.example`).

## Portão de qualidade

```sh
pnpm typecheck && pnpm lint && pnpm test && pnpm build
pnpm format:check
```

Roda em todos os pacotes (`pnpm -r`) e no GitHub Actions (`.github/workflows/ci.yml`, job
`quality-gate`). Os testes da API usam Postgres e Redis reais: `pnpm dev:infra` antes. O Vitest
não lê o `apps/api/.env`; sem `DATABASE_URL_TEST`/`REDIS_URL_TEST` exportados ele usa
`boramarca_test` e o Redis db 1. `pnpm eval` (avaliação da IA) fica fora do portão e só roda com
chaves (`PENDENCIAS-HUMANAS.md`, item 2).

## Verificação do fluxo de ponta a ponta

```sh
pnpm dev:infra
node scripts/verificar-fluxo.mjs
```

Confere a infra, cria o banco descartável `bm_fluxo` (com `btree_gist`), migra e popula, sobe a API
na porta 3355 com WhatsApp e IA simulados (`apps/api/scripts/api-fluxo.ts`, sem chaves), manda as
mensagens do fluxo do PDF pelo webhook e confere tudo pela API. No fim encerra a API, apaga
`bm_fluxo` e limpa o Redis db 7. Nada sai da máquina. Termina com `TUDO OK` (cerca de 5 minutos).
Variáveis opcionais: `FLUXO_DB`, `FLUXO_REDIS_DB`, `FLUXO_PORT`.

## Produção

Uma VPS (2 a 4 GB) com Docker e o plugin Compose. `infra/docker-compose.prod.yml` sobe Caddy (TLS
automático), site, API, migrações, Postgres, Redis e motor do WhatsApp; só o Caddy publica portas (80 e
443). Primeira vez: DNS, segredos e conta de revisão em `PENDENCIAS-HUMANAS.md`, itens 1 e 6.

### Arquivo de ambiente

```sh
cp infra/.env.prod.example infra/.env.prod   # nunca versionar; guarde uma cópia fora da VPS
# preencha todo change-me (segredos: openssl rand -base64 48; DATA_ENCRYPTION_KEY: openssl rand -base64 32)
```

**Sem `infra/.env.prod` o compose falha de propósito.** As variáveis obrigatórias
(`POSTGRES_PASSWORD`, `REDIS_PASSWORD`, `MOTOR_API_KEY`, `WHATSAPP_WEBHOOK_SECRET`, `ACME_EMAIL`, `API_DOMAIN`,
`SITE_DOMAIN`) são `${VAR:?}`, então `docker compose -f infra/docker-compose.prod.yml config` sem
`--env-file` sai com "required variable ... is missing a value". Use sempre `--env-file`. Para só
validar o arquivo de compose sem segredos:

```sh
docker compose -f infra/docker-compose.prod.yml --env-file infra/.env.prod.example config --quiet
```

A API também se recusa a subir em produção com segredo `change-me`, segredos JWT iguais ou
`WHATSAPP_WEBHOOK_SECRET` com menos de 16 caracteres.

### Subir

Todos os comandos abaixo na raiz do repositório. Para encurtar:

```sh
alias dc='docker compose -f infra/docker-compose.prod.yml --env-file infra/.env.prod'

dc up -d --build      # constrói as imagens boramarca-api e boramarca-web com a tag RELEASE
dc ps                 # migrate "exited (0)"; os demais "healthy"
dc logs migrate       # migrações aplicadas
dc logs caddy         # certificados emitidos na primeira requisição
curl https://api.boramarca.com.br/health
```

O serviço `migrate` aplica as migrações e sai; a API só sobe depois que ele termina bem. O webhook
do motor aponta para `http://api:3333` dentro da rede do Docker.

### Conta de revisão das lojas

`REVIEW_PHONE` (um número que não é de nenhuma conta real) e `REVIEW_OTP` (6 dígitos) no
`infra/.env.prod`, depois `dc up -d api`. Sem as duas, a conta de revisão fica desligada. A API
cria o "Espaço Demonstração (revisão)" no primeiro login, com WhatsApp simulado (nunca envia de
verdade); recusa um número que já seja conta real (`403 REVIEW_PHONE_IN_USE`) e trava o número por
uma hora depois de 10 códigos errados. Os valores vão só nas notas de revisão coladas nos consoles
das lojas, nunca no git.

### Mudar variáveis

- Da API (`JWT_*`, chaves de IA, `REVIEW_*`, `ALEXA_*`...): edite `infra/.env.prod` e `dc up -d api`.
- Do site (`SUPPORT_EMAIL`, `PLAY_URL`, `APPSTORE_URL`, domínios): viram `NEXT_PUBLIC_*` no build,
  então `dc up -d --build web`.

## Produção na VPS (atual)

A produção roda na VPS compartilhada 72.60.10.108 (outros projetos no mesmo host). Difere do
`docker-compose.prod.yml` puro em três pontos, todos em `infra/docker-compose.vps.yml`:

- o **nginx do host** faz o HTTPS (certbot, webroot `/var/www/html`); o Caddy fica desligado.
  Site: `/etc/nginx/sites-available/boramarca` (cópia de `infra/vps/nginx-host.conf`);
- `web` escuta em `127.0.0.1:3150` e `api` em `127.0.0.1:3151` (`WEB_PORT`/`API_PORT`);
- as imagens vêm prontas do GHCR (`ghcr.io/fernandinhomartins40/boramarca-api|web`): a VPS não compila.

**Deploy:** todo push na `main` (fora `docs/`, `*.md` e `apps/mobile/`) roda `deploy.yml`: portão
(`ci.yml`) → build e push das imagens → SSH na VPS com uma chave que só executa
`/usr/local/bin/boramarca-deploy` (cópia de `infra/vps/boramarca-deploy`). O script sincroniza o
código em `/opt/boramarca`, grava `RELEASE=<sha>` em `infra/.env.prod`, baixa as imagens, sobe
(`migrate` antes da `api`) e confere a saúde local. Em seguida o workflow confere HTTPS externo
(`https://boramarca.com.br/` e `https://api.boramarca.com.br/health`). Segredos do GitHub:
`VPS_HOST`, `VPS_SSH_KEY`, `VPS_KNOWN_HOSTS`. Nunca crie branch: o deploy só olha a `main`.

**Rollback automático e manual:**
- Se o `docker compose up` ou o healthcheck local falhar dentro do `boramarca-deploy`, o próprio
  script volta `git` e `RELEASE=` para `RELEASE_ANTERIOR`, sobe os contêineres anteriores e sai com
  erro para o workflow falhar.
- Se o deploy local passar mas a etapa `Conferir HTTPS` do `deploy.yml` falhar, o passo
  `Rollback automático na VPS` chama `/usr/local/bin/boramarca-deploy` com a `RELEASE_ANTERIOR`
  capturada da saída do deploy (ou `github.event.before` como reserva) e revalida o HTTPS.
- Rollback manual na VPS: troque `RELEASE=` em `/opt/boramarca/infra/.env.prod` pelo SHA anterior
  (a imagem da release anterior fica guardada) e rode o `up -d` abaixo. Se a release quebrada
  aplicou migração incompatível com a versão anterior, restaure o backup do Postgres.

**Monitor agendado (`.github/workflows/monitor.yml`):** a cada 5 minutos (e sob demanda por
"Run workflow") verifica `https://api.boramarca.com.br/health` (HTTP 200 e `"status":"ok"`) e
`https://boramarca.com.br/`. Quando falha, o GitHub envia notificação do workflow; opcionalmente,
defina o segredo `MONITOR_WEBHOOK_URL` (Slack, Discord ou webhook JSON genérico) para receber
alerta imediato. O motor do WhatsApp roda apenas na rede interna do Docker e não fica exposto na
internet.

**Homologação (`api-homolog.boramarca.com.br`):** passo a passo completo de criação e isolamento em
[`HOMOLOGACAO.md`](HOMOLOGACAO.md).

**Comando base na VPS** (`ssh digiurban-vps`):

```sh
cd /opt/boramarca
C="docker compose --env-file infra/.env.prod -f infra/docker-compose.prod.yml -f infra/docker-compose.vps.yml"
$C ps; $C logs --tail=100 api; $C up -d
```

**Mudou `boramarca-deploy` ou `nginx-host.conf`?** Copie de novo para a VPS
(`scp infra/vps/boramarca-deploy digiurban-vps:/usr/local/bin/`) — o deploy não reinstala esses dois.
`infra/vps/preparar-vps.sh` refaz a preparação inteira e é idempotente.

**Apps nativos:** `.github/workflows/apps-nativos.yml` compila Android e iOS no GitHub (sem Mac).
No push só confere que compila; pelo botão "Run workflow" assina e envia, se os segredos existirem.

## E-mail transacional

A API manda e-mail pelo Velomail (servidor de e-mail próprio; domínio `boramarca.com.br` com SPF, DKIM e DMARC já verificados). O código fica em `apps/api/src/lib/mail/` (`mailer.ts`: transporte e fila; `templates.ts`: layout e textos).

- **O que sai:** confirmação do e-mail do profissional (link de uso único, 24 h), boas-vindas ao confirmar, comprovante de exclusão de conta (só para e-mail confirmado) e aviso ao time a cada lead/mensagem do formulário do site (para `MAIL_OPS_TO`).
- **Fila:** cada e-mail é um job na fila BullMQ `email` (6 tentativas, espera exponencial a partir de 2 s). O job é apagado do Redis ao ser entregue; falhas ficam 7 dias e aparecem no log como `queue job failed`.
- **Variáveis** (`infra/.env.prod`): `VELOMAIL_API_KEY` (chave só de envio), `VELOMAIL_API_URL`, `MAIL_FROM`, `MAIL_REPLY_TO`, `MAIL_OPS_TO`, `PUBLIC_SITE_URL` (logo e página de resultado), `PUBLIC_API_BASE_URL` (link de confirmação). Sem a chave nada sai: o e-mail só vai para o log (sem o corpo em produção).
- **Conferir o visual:** `pnpm --filter @boramarca/api email:preview` grava os HTML em `apps/api/email-previews/` (fora do git). Capturas de referência em `apps/api/docs/emails/`. A logo é `apps/web/public/email/logo-horizontal-negativo.png`, servida pelo site em `https://boramarca.com.br/email/`; o site precisa estar no ar para a logo aparecer.
- **Testar de verdade:** cadastre seu e-mail em Ajustes → Conta no app (ou em Plano, no painel) e abra o link. No log da API aparece `e-mail enviado` (destinatário mascarado). Se o Velomail recusar, o log mostra o status e a fila tenta de novo.

## Cobrança (Asaas)

Assinatura dos profissionais: teste grátis de 14 dias e depois assinatura no painel (Plano), paga pelo Asaas. Tudo em
`docs/COBRANCA.md`; ligar em produção: `docs/PENDENCIAS-HUMANAS.md`, item 19.

- **Variáveis** (`infra/.env.prod`): `ASAAS_API_KEY` (aspas simples), `ASAAS_WEBHOOK_TOKEN`, `ASAAS_API_URL` (padrão
  produção), `BILLING_GRACE_DAYS` (7). Sem a chave, assinar responde 503 e o resto funciona.
- **Webhook:** `https://api.boramarca.com.br/v1/webhooks/asaas`. No log: `cobrança: webhook ignorado` (corpo de outro
  produto da conta, normal), `cobrança: evento que pede atenção` (estorno, chargeback, assinatura removida no Asaas).
- **Expiração:** job de hora em hora `billing-expire` (fila `reminders`); no log `assinatura expirada: automação pausada`.
  Expirado = agenda e app funcionam, a IA não responde sozinha e os lembretes pausam.
- **Liberar uma conta sem cobrança** (parceiro, demonstração):
  `update salons set subscription_status='active', trial_ends_at=null where id='<id>'` no Postgres (sem assinatura no
  Asaas = isenta).
- **Cadastro por e-mail:** os códigos ficam no Redis (`emailcode:*`, 10 min) e saem pela fila `email`. Se o Velomail
  estiver fora, ninguém novo consegue se cadastrar: veja `e-mail enviado` / `queue job failed` no log.

## Atualização

1. Faça uma cópia de segurança (abaixo).
2. `git pull`.
3. Em `infra/.env.prod`, troque `RELEASE` para uma tag nova (ex.: a data, `2026-11-16`) e anote a
   anterior. As imagens antigas ficam guardadas com a tag velha.
4. `dc up -d --build`. O `migrate` aplica as migrações novas antes de a API subir.
5. Confira `dc ps`, `dc logs migrate` e `/health`.

Voltar atrás: `RELEASE` com a tag anterior e `dc up -d` (sem `--build`). Se a versão nova aplicou
migração, a imagem antiga pode não entender o banco: restaure a cópia feita no passo 1.

**Motor do WhatsApp (`apps/motor`):** tem imagem própria, com a etiqueta igual à versão da pasta no git
(`git rev-parse HEAD:apps/motor`, gravada em `MOTOR_TAG` pelo deploy). Deploy que não mexe nessa pasta
não reinicia o contêiner e não derruba conexão nenhuma; quando mexe, os números voltam sozinhos em
segundos. Antes de publicar mudança ali, teste um pareamento real (`apps/motor/README.md`). As
sessões ficam no volume `motor_data`.

**Troca da Evolution pelo motor próprio (uma vez):** antes do push, reinstale o
`boramarca-deploy` na VPS (o antigo tenta baixar a Evolution, que não está mais no compose, e para sem
mudar nada). Quem estava conectado precisa conectar de novo: a API percebe na subida e avisa "WhatsApp
desconectado". O volume `evolution_instances` e o banco `evolution` ficam parados na VPS, para permitir
voltar atrás; apague só depois de o motor novo estar estável.

## Transcrição e voz (serviço `whisper`)

Contêiner `whisper` (speaches 0.8.3, CPU) no compose de produção: transcreve os áudios do WhatsApp e
do assistente (`/v1/audio/transcriptions`) e gera a fala do assistente (`/v1/audio/speech`). Sem
custo por uso; ~800 MB de RAM com os dois modelos carregados. A chave (`TRANSCRIBE_API_KEY` =
`TTS_API_KEY`) só vale dentro da rede do Docker.

Os modelos ficam no volume `whisper_models`. Baixe uma vez (ou depois de apagar o volume):

```sh
C="docker compose --env-file infra/.env.prod -f infra/docker-compose.prod.yml -f infra/docker-compose.vps.yml"
for m in Systran/faster-whisper-small speaches-ai/piper-pt_BR-faber-medium; do
  $C exec -T api node -e "fetch('http://whisper:8000/v1/models/$m',{method:'POST',headers:{authorization:'Bearer '+process.env.TRANSCRIBE_API_KEY}}).then(r=>r.text()).then(console.log)"
done
```

A imagem é pública mas o GHCR a recusa com o login do deploy, então o `boramarca-deploy` a baixa
sem login quando ela falta.

## Cópia de segurança e restauração do Postgres

**Na VPS atual (ativo desde 21/11/2026):** `infra/vps/backup.sh`, às 03:40, arquivos
`boramarca-AAAAMMDD-HHMM.dump` (`pg_dump -Fc`) em `/opt/boramarca-backups`,
guardados 14 dias; registro em `backup.log` e recibo em `ULTIMA_COPIA`. Restaurar:
`pg_restore -U boramarca -d <banco_vazio> arquivo.dump` dentro do contêiner `postgres`. O exemplo
abaixo é o genérico.

**Cifra e cópia fora da VPS (`infra/vps/copia-externa.sh`).** Uma vez:

1. No seu computador: `age-keygen -o ~/boramarca-backup.txt`. Guarde esse arquivo (chave privada)
   num cofre de senhas; ele nunca vai para a VPS.
2. Na VPS: `age-keygen -y` mostra a chave pública a partir do arquivo; ponha só a linha `age1…` em
   `/opt/boramarca-backups/chave-publica.age`. A partir da próxima rodada as cópias saem como
   `.dump.age` e nenhum dump sem cifra fica no disco.
3. Rode `bash infra/vps/preparar-vps.sh` de novo (é idempotente): ele instala o `age` e o
   `/etc/cron.d/boramarca`, que roda `backup.sh` e `logs-30-dias.sh` das cópias em
   `/opt/boramarca/infra/vps` (o deploy as atualiza) e tira a linha antiga do crontab do root.
4. Na máquina da cópia (fora da VPS), cron diário depois das 03:40:
   `bash copia-externa.sh --origem root@IP_DA_VPS:/opt/boramarca-backups/ --destino ~/backups-boramarca --identidade ~/boramarca-backup.txt`.
   Ele recusa cópia sem cifra (saída 2), puxa só `.dump.age`, confere que cada um abre com a sua
   chave e é um `pg_dump`, apaga do destino o que passou de 30 dias (só se houver cópia recente) e
   deixa o recibo `ULTIMA_COPIA_EXTERNA` na VPS.

Testes dos três scripts com dados fictícios: `bash infra/vps/test/testar-scripts.sh` (também no CI).

A política de privacidade promete cópias guardadas por **até 30 dias**. Salve as do banco
`boramarca`. As sessões do WhatsApp (volume `motor_data`) ficam de fora de propósito: valem como senha e, se o
volume se perder, basta cada profissional conectar de novo.

Script diário, por exemplo `/usr/local/bin/boramarca-backup.sh` (ajuste o caminho do repositório e
`-U` se mudou `POSTGRES_USER`):

```sh
#!/bin/sh
set -eu
cd /srv/boramarca
DEST=/var/backups/boramarca
mkdir -p "$DEST"
DC="docker compose -f infra/docker-compose.prod.yml --env-file infra/.env.prod"
for DB in boramarca; do
  $DC exec -T postgres pg_dump -U boramarca -Fc "$DB" > "$DEST/$DB-$(date +%F).dump"
done
find "$DEST" -name '*.dump' -mtime +29 -delete   # rotação: até 30 dias
```

Cron (`crontab -e` como root): `15 3 * * * /usr/local/bin/boramarca-backup.sh`. Copie a pasta para
fora da VPS (armazenamento de objetos ou outro servidor) com a mesma rotação de 30 dias.

Restaurar (para a API, restaura e sobe de novo):

```sh
dc stop api
dc exec -T postgres pg_restore -U boramarca -d boramarca --clean --if-exists --no-owner < /var/backups/boramarca/boramarca-AAAA-MM-DD.dump
dc up -d api
```

Testar uma cópia sem tocar no banco real:

```sh
dc exec postgres createdb -U boramarca restauracao_teste
dc exec -T postgres pg_restore -U boramarca -d restauracao_teste --no-owner < /var/backups/boramarca/boramarca-AAAA-MM-DD.dump
dc exec postgres psql -U boramarca -d restauracao_teste -c 'select count(*) from professionals'
dc exec postgres dropdb -U boramarca restauracao_teste
```

O Redis guarda as filas (lembretes, prazos de Decisões) com AOF no volume `redis_data`; não precisa
de cópia à parte, mas `down -v` o apaga.

## Logs por 30 dias

A política promete registros técnicos por até 30 dias. O compose usa o driver `json-file` girando
por tamanho (5 arquivos de 10 MB por serviço), o que com pouco tráfego guarda mais de 30 dias. Por
isso `infra/vps/logs-30-dias.sh` roda às 03:20 (`/etc/cron.d/boramarca`, instalado pelo
`preparar-vps.sh`): guarda o log do dia de cada contêiner do projeto `boramarca-prod` em
`<log>.AAAAMMDD-HHMMSS.gz`, esvazia o arquivo ativo e apaga os girados com mais de 30 dias. Os
contêineres dos outros projetos da VPS não são tocados. Registro em `/var/log/boramarca-logs.log`;
ler um dia antigo: `zcat /var/lib/docker/containers/<id>/<id>-json.log.AAAAMMDD-*.gz`.

Os logs da API não trazem telefone nem texto de mensagem em nível `info`
(`apps/api/src/lib/logger.ts`). O job diário `retention` da API apaga contatos do site com mais de
12 meses e o `audit_log` com mais de 90 dias.

## Quando algo cai

- **Sessão do WhatsApp caiu:** o app mostra a faixa vermelha "WhatsApp desconectado"; o
  profissional toca nela e reconecta (QR ou código). As respostas pendentes saem ao reconectar; as
  com mais de 30 minutos são descartadas e ficam no `audit_log`. No servidor:
  `dc logs --since 1h motor` e `dc ps`; se o motor estiver `unhealthy`, `dc restart motor` (os números
  já pareados voltam sozinhos).
- **API fora:** `dc ps`, `dc logs --since 30m api`. Se o `migrate` falhou, a API nem sobe:
  `dc logs migrate`.
- **Certificado:** `dc logs caddy`; confira se o DNS ainda aponta para a VPS e se 80/443 estão
  abertas.
- **Memória e CPU:** `docker stats --no-stream`. Limites no compose: motor do WhatsApp 1 CPU / 1 GB,
  Whisper 2 CPUs / 2 GB (`1.5` CPU / 2 GB na VPS compartilhada em `docker-compose.vps.yml`), API
  512 MB, Postgres 512 MB, site 384 MB, Redis 256 MB (`maxmemory 200mb`, sem descarte), Caddy
  128 MB. O motor cresce com o número de sessões conectadas; se encostar no limite, aumente o
  limite e a VPS antes de aceitar mais profissionais.
