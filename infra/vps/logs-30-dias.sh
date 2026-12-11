#!/usr/bin/env bash
# Bora Marca: registros dos contêineres guardados por no máximo 30 dias (política de privacidade;
# PENDENCIAS-HUMANAS item 7). O Docker gira o json-file só por tamanho (5 x 10 MB), o que com
# pouco tráfego guarda meses. Este script, uma vez por dia:
#   1. acha o arquivo de log de cada contêiner do projeto boramarca-prod (só dele: a VPS é
#      compartilhada e os outros projetos não são tocados);
#   2. guarda o conteúdo do dia em <log>.AAAAMMDD-HHMMSS.gz e esvazia o arquivo ativo (o Docker
#      continua escrevendo nele normalmente);
#   3. apaga, na pasta de cada contêiner, os arquivos girados (.gz deste script e .1..4 do Docker)
#      com mais de 30 dias.
#
# Roda da cópia do repositório na VPS (/opt/boramarca/infra/vps/logs-30-dias.sh, atualizada a cada deploy)
# pelo /etc/cron.d/boramarca que o infra/vps/preparar-vps.sh instala: 03:20, saída em /var/log/boramarca-logs.log.
# Ler logs antigos: zcat /var/lib/docker/containers/<id>/<id>-json.log.AAAAMMDD-*.gz
#
# Variáveis para teste e ajuste: LOG_PATHS (lista de arquivos, separados por espaço, no lugar da
# consulta ao Docker), DIAS_LOGS (padrão 30), PROJETO (padrão boramarca-prod).
set -Eeuo pipefail
umask 077
DIAS="${DIAS_LOGS:-30}"
PROJETO="${PROJETO:-boramarca-prod}"
[[ "$DIAS" =~ ^[0-9]+$ ]] || { echo "ERRO: DIAS_LOGS precisa ser um número"; exit 1; }

if [[ -n "${LOG_PATHS:-}" ]]; then
  read -r -a caminhos <<<"$LOG_PATHS"
else
  mapfile -t ids < <(docker ps -aq --filter "label=com.docker.compose.project=$PROJETO")
  caminhos=()
  for id in "${ids[@]}"; do
    p="$(docker inspect --format '{{.LogPath}}' "$id" 2>/dev/null || true)"
    [[ -n "$p" ]] && caminhos+=("$p")
  done
fi

ts="$(date +%Y%m%d-%H%M%S)"
girados=0 apagados=0
for log in "${caminhos[@]}"; do
  [[ -f "$log" ]] || continue
  if [[ -s "$log" ]]; then
    # copia e esvazia (mesma ideia do copytruncate do logrotate): o Docker mantém o arquivo aberto
    gzip -c -- "$log" >"$log.$ts.gz.tmp"
    mv -- "$log.$ts.gz.tmp" "$log.$ts.gz"
    : >"$log"
    girados=$((girados + 1))
  fi
  dir="$(dirname -- "$log")" base="$(basename -- "$log")"
  n="$(find "$dir" -maxdepth 1 -type f -name "$base.*" -mtime +"$DIAS" -print -delete | wc -l)"
  apagados=$((apagados + n))
done
echo "$(date -Is) ok contêineres=${#caminhos[@]} girados=$girados apagados=$apagados (mais de $DIAS dias)"
