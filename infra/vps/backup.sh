#!/bin/sh
# Bora Marca: pg_dump diário (bancos boramarca e evolution), comprimido, 14 dias.
# Instalado em /opt/boramarca-backups/backup.sh; cron do root: 40 3 * * * /opt/boramarca-backups/backup.sh >> /opt/boramarca-backups/backup.log 2>&1
set -eu
cd /opt/boramarca
D=/opt/boramarca-backups
TS=$(date +%Y%m%d-%H%M)
C="docker compose --env-file infra/.env.prod -f infra/docker-compose.prod.yml -f infra/docker-compose.vps.yml"
for db in boramarca evolution; do
  $C exec -T postgres sh -c "pg_dump -U \"\$POSTGRES_USER\" -Fc $db" > "$D/$db-$TS.dump.tmp"
  mv "$D/$db-$TS.dump.tmp" "$D/$db-$TS.dump"
done
find "$D" -name "*.dump" -mtime +14 -delete
echo "$(date -Is) ok $(ls -1 $D/*.dump | wc -l) arquivos"
