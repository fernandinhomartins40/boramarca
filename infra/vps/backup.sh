#!/bin/sh
# Bora Marca: pg_dump diário (bancos boramarca e evolution), formato custom, guardado 14 dias.
# Roda da cópia do repositório na VPS (/opt/boramarca/infra/vps/backup.sh, atualizada a cada deploy) pelo
# /etc/cron.d/boramarca que o infra/vps/preparar-vps.sh instala: 03:40, saída em /opt/boramarca-backups/backup.log.
#
# Cifra (opcional, recomendada antes da cópia externa): com a chave PÚBLICA do age em
# /opt/boramarca-backups/chave-publica.age (ou em BACKUP_CHAVE_PUBLICA), cada dump sai como .dump.age
# e o arquivo sem cifra nunca fica no disco. A chave privada fica FORA da VPS (cofre de senhas).
# Sem a chave, segue gerando .dump como antes e registra "cifrado=nao" no recibo.
#
# Recibo: ULTIMA_COPIA, uma linha "<data ISO> arquivos=<n> cifrado=<sim|nao>", lido pela cópia externa
# (infra/vps/copia-externa.sh).
#
# Variáveis só para teste e ajuste: BACKUP_DIR, APP_DIR, BACKUP_DIAS, DUMP_CMD (comando que recebe o
# nome do banco e escreve o dump na saída padrão).
set -eu
D=${BACKUP_DIR:-/opt/boramarca-backups}
APP=${APP_DIR:-/opt/boramarca}
DIAS=${BACKUP_DIAS:-14}
TS=$(date +%Y%m%d-%H%M)
C="docker compose --env-file infra/.env.prod -f infra/docker-compose.prod.yml -f infra/docker-compose.vps.yml"

dump() {
  if [ -n "${DUMP_CMD:-}" ]; then
    $DUMP_CMD "$1"
  else
    (cd "$APP" && $C exec -T postgres sh -c "pg_dump -U \"\$POSTGRES_USER\" -Fc $1")
  fi
}

CHAVE=${BACKUP_CHAVE_PUBLICA:-}
if [ -z "$CHAVE" ] && [ -f "$D/chave-publica.age" ]; then
  CHAVE=$(grep -E '^age1[0-9a-z]+$' "$D/chave-publica.age" | head -1 || true)
fi
if [ -n "$CHAVE" ]; then
  echo "$CHAVE" | grep -qE '^age1[0-9a-z]{58}$' || { echo "$(date -Is) ERRO: chave pública do age inválida"; exit 1; }
  command -v age >/dev/null || { echo "$(date -Is) ERRO: chave configurada, mas o age não está instalado (apt-get install age)"; exit 1; }
fi

umask 077
mkdir -p "$D"
for db in boramarca evolution; do
  if [ -n "$CHAVE" ]; then
    f="$D/$db-$TS.dump.age"
    # sh não tem pipefail: a falha do dump vira um arquivo de marca, conferido logo abaixo
    { dump "$db" || : > "$f.falhou"; } | age -r "$CHAVE" -o "$f.tmp"
    if [ -e "$f.falhou" ]; then rm -f "$f.falhou" "$f.tmp"; echo "$(date -Is) ERRO: pg_dump de $db falhou"; exit 1; fi
  else
    f="$D/$db-$TS.dump"
    dump "$db" > "$f.tmp"
  fi
  [ -s "$f.tmp" ] || { rm -f "$f.tmp"; echo "$(date -Is) ERRO: dump vazio de $db"; exit 1; }
  mv "$f.tmp" "$f"
done
find "$D" -maxdepth 1 \( -name '*.dump' -o -name '*.dump.age' \) -mtime +"$DIAS" -delete
find "$D" -maxdepth 1 -name '*.tmp' -mtime +1 -delete

n=$(find "$D" -maxdepth 1 \( -name '*.dump' -o -name '*.dump.age' \) | wc -l | tr -d ' ')
cifrado=nao; [ -n "$CHAVE" ] && cifrado=sim
echo "$(date -Is) arquivos=$n cifrado=$cifrado" > "$D/ULTIMA_COPIA"
echo "$(date -Is) ok $n arquivos cifrado=$cifrado"
