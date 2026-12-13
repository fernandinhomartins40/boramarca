# Ambiente de homologação (`api-homolog`)

Como criar e operar o ambiente de homologação referenciado como `https://api-homolog.boramarca.com.br` no perfil `preview` do app (`apps/mobile/eas.json`, `apps/mobile/README.md` e `apps/mobile/store/PUBLICAR.md`).

> **Estado atual:** este ambiente ainda **não existe no DNS nem na VPS** (ação humana: criar DNS, preparar diretório/env e certificado). Nenhum comando abaixo deve ser executado sobre `/opt/boramarca` (produção).

## Regras de isolamento (obrigatórias)

- **Nunca compartilhe com produção:** banco de dados, Redis, volumes Docker, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `WHATSAPP_WEBHOOK_SECRET`, `DATA_ENCRYPTION_KEY`, chave Asaas de produção ou número de WhatsApp real de cliente.
- **Projeto Compose separado:** use sempre `-p boramarca-homolog` e um diretório próprio (`/opt/boramarca-homolog`). Os volumes criados ficam isolados dos de `boramarca-prod`.
- **Portas locais separadas:** use `WEB_PORT=3160` e `API_PORT=3161` (produção usa `3150` e `3151`).
- **Cobrança e envio seguros:** use `ASAAS_API_URL=https://api-sandbox.asaas.com/v3` com chave de sandbox (ou deixe `ASAAS_API_KEY` vazia) e um **chip secundário** para testes de WhatsApp.
- **Nunca rode `down -v` sem conferir `-p boramarca-homolog`:** `down -v` no projeto de produção apaga o banco e as sessões reais.

## 1. DNS e escolha de servidor

1. No painel de DNS de `boramarca.com.br`, crie os registros `A` apontando para a VPS escolhida:
   - `api-homolog.boramarca.com.br` (obrigatório para o perfil `preview` do app)
   - `homolog.boramarca.com.br` (opcional, para testar o site e o painel web sem tocar em produção)
2. **Atenção à memória na VPS compartilhada (`72.60.10.108`):** o stack completo com `whisper` tem limites somados de ~4,5 GB (Postgres 512 MB, Redis 256 MB, API 512 MB, Web 384 MB, Evolution 1 GB, Whisper 2 GB).
   - Se a VPS compartilhada não tiver folga de RAM, use uma VPS separada (2 a 4 GB) **ou** suba homologação sem o serviço `whisper` (subindo apenas `postgres redis evolution migrate api web` e deixando `TRANSCRIBE_API_KEY` / `TTS_API_KEY` vazias).

## 2. Preparar diretório e variáveis na VPS

No servidor (como `root`), fora de `/opt/boramarca`:

```sh
git clone https://github.com/fernandinhomartins40/boramarca.git /opt/boramarca-homolog
cd /opt/boramarca-homolog
umask 077
cp infra/.env.prod.example infra/.env.homolog
```

Edite `/opt/boramarca-homolog/infra/.env.homolog` (nunca versione este arquivo) com segredos **novos** (`openssl rand -hex 24` / `openssl rand -hex 48`):

| Variável | Valor em homologação | Observação |
|---|---|---|
| `SITE_DOMAIN` | `homolog.boramarca.com.br` | ou `boramarca.com.br` se não subir o site de homologação |
| `API_DOMAIN` | `api-homolog.boramarca.com.br` | mesmo host de `apps/mobile/eas.json` (`preview`) |
| `ACME_EMAIL` | e-mail operacional | exigido pelo compose mesmo com Caddy desligado |
| `WEB_PORT` | `3160` | diferente de produção (`3150`) |
| `API_PORT` | `3161` | diferente de produção (`3151`) |
| `RELEASE` | `latest` ou `<sha>` | SHA de 40 caracteres publicado no GHCR |
| `POSTGRES_PASSWORD`, `REDIS_PASSWORD`, `EVOLUTION_API_KEY` | valores novos | gerados só para homologação |
| `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `WHATSAPP_WEBHOOK_SECRET` | valores novos | diferentes entre si e diferentes de produção |
| `PUBLIC_SITE_URL` | `https://homolog.boramarca.com.br` | links de e-mail de teste |
| `PUBLIC_API_BASE_URL` | `https://api-homolog.boramarca.com.br` | confirmação de e-mail |
| `ASAAS_API_URL` | `https://api-sandbox.asaas.com/v3` | **nunca** use chave de produção em homologação |
| `ASAAS_API_KEY`, `ASAAS_WEBHOOK_TOKEN` | chave de sandbox ou vazias | vazio desliga cobrança (HTTP 503) |
| `VELOMAIL_API_KEY` | vazia (ou chave de teste) | vazia registra e-mails só no log |
| `FIREBASE_PROJECT_ID` | vazio ou `rapidinho-entrega` | se ligar SMS, autorize `homolog.boramarca.com.br` no Firebase |
| `LLM_PRIMARY_*`, `LLM_FALLBACK_*` | chave de teste ou vazias | vazias deixam a IA desligada |
| `LLM_HEALTH_PRIMARY_*`, `LLM_HEALTH_FALLBACK_*` | opcionais (saúde) | roteia `HEALTH_PROFESSIONS` para modelo fora da China (`docs/ADR-ia-saude.md`) |
| `REVIEW_PHONE`, `REVIEW_OTP` | número fictício + 6 dígitos | opcional para testar a conta de revisão |

Confira o arquivo antes de subir (não envia nada e valida a interpolação):

```sh
docker compose -p boramarca-homolog --env-file infra/.env.homolog \
  -f infra/docker-compose.prod.yml -f infra/docker-compose.vps.yml config --quiet
```

## 3. Nginx do host e certificado TLS

Crie `/etc/nginx/sites-available/boramarca-homolog` (espelhando `infra/vps/nginx-host.conf`, mas nas portas `3160`/`3161` e sem tocar em `/etc/nginx/sites-available/boramarca`):

1. Primeiro crie apenas o bloco HTTP na porta 80 com `location /.well-known/acme-challenge/ { root /var/www/html; allow all; }`, ative o link em `/etc/nginx/sites-enabled/boramarca-homolog`, rode `nginx -t && systemctl reload nginx` e emita o certificado:

```sh
certbot certonly -n --agree-tos --register-unsafely-without-email --webroot -w /var/www/html \
  --cert-name api-homolog.boramarca.com.br \
  -d api-homolog.boramarca.com.br -d homolog.boramarca.com.br
```

2. Em seguida substitua `/etc/nginx/sites-available/boramarca-homolog` pela configuração HTTPS completa:

```nginx
server {
    listen 80;
    listen [::]:80;
    server_name homolog.boramarca.com.br api-homolog.boramarca.com.br;

    location /.well-known/acme-challenge/ { root /var/www/html; allow all; }
    location / { return 301 https://$host$request_uri; }
}

server {
    listen 443 ssl http2;
    listen [::]:443 ssl http2;
    server_name homolog.boramarca.com.br;

    ssl_certificate     /etc/letsencrypt/live/api-homolog.boramarca.com.br/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/api-homolog.boramarca.com.br/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;
    gzip on;
    gzip_types text/css application/javascript application/json image/svg+xml;

    location /.well-known/acme-challenge/ { root /var/www/html; allow all; }

    location / {
        proxy_pass http://127.0.0.1:3160;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Forwarded-Proto https;
    }
}

server {
    listen 443 ssl http2;
    listen [::]:443 ssl http2;
    server_name api-homolog.boramarca.com.br;

    ssl_certificate     /etc/letsencrypt/live/api-homolog.boramarca.com.br/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/api-homolog.boramarca.com.br/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;

    client_max_body_size 25m;

    location /.well-known/acme-challenge/ { root /var/www/html; allow all; }

    location / {
        proxy_pass http://127.0.0.1:3161;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection $connection_upgrade;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Forwarded-Proto https;
        proxy_read_timeout 3600s;
        proxy_send_timeout 300s;
    }
}
```

Valide e recarregue o nginx:

```sh
nginx -t && systemctl reload nginx
```

## 4. Subir, atualizar e conferir

Defina um alias dedicado (note o `-p boramarca-homolog` explícito):

```sh
cd /opt/boramarca-homolog
CH="docker compose -p boramarca-homolog --env-file infra/.env.homolog -f infra/docker-compose.prod.yml -f infra/docker-compose.vps.yml"
```

Subir com as imagens publicadas no GHCR (sem `whisper` se a VPS estiver justa de RAM):

```sh
$CH pull postgres redis evolution migrate api web
$CH up -d --no-build postgres redis evolution migrate api web
$CH ps
curl -fsS https://api-homolog.boramarca.com.br/health
```

Para subir também o `whisper`, inclua `whisper` na lista do `up -d` e baixe os modelos no volume do projeto `boramarca-homolog` (veja `docs/OPERACAO.md`, "Transcrição e voz").

**Atualizar para um commit específico:**

```sh
cd /opt/boramarca-homolog
git fetch origin main && git reset --hard <SHA>
sed -i 's/^RELEASE=.*/RELEASE=<SHA>/' infra/.env.homolog
$CH pull api web migrate
$CH up -d --no-build api web migrate
```

**Retenção de logs em homologação:** reaproveite o mesmo script de 30 dias passando o nome do projeto:

```sh
PROJETO=boramarca-homolog bash /opt/boramarca-homolog/infra/vps/logs-30-dias.sh
```

**Parar ou zerar homologação:**

- Parar preservando o banco de testes: `$CH down`
- Zerar completamente (apaga **somente** os volumes de `boramarca-homolog`): `$CH down -v`

## 5. Uso com o app mobile (`preview`)

O perfil `preview` de `apps/mobile/eas.json` já aponta para `EXPO_PUBLIC_API_URL=https://api-homolog.boramarca.com.br`. Depois que `https://api-homolog.boramarca.com.br/health` responder `{"status":"ok",...}`:

1. Gere o build `preview` (ou rode o app com `EXPO_PUBLIC_DATA_SOURCE=api EXPO_PUBLIC_API_URL=https://api-homolog.boramarca.com.br`).
2. Faça login com a conta de revisão (ou conta de teste) e valide agenda, Decisões, pareamento com chip secundário e cobrança em sandbox.
3. Para testar o site/painel apontando para `api-homolog`, construa a imagem `web` com `NEXT_PUBLIC_API_URL=https://api-homolog.boramarca.com.br` (a imagem pronta do GHCR tem `NEXT_PUBLIC_API_URL=https://api.boramarca.com.br` embutido no build).
