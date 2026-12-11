#!/usr/bin/env bash
# =============================================================================
# Bora Marca: cópia das cópias de segurança para FORA da VPS (PENDENCIAS-HUMANAS item 7)
#
# Roda numa máquina que NÃO é a VPS (o computador do dono ou outro servidor) e PUXA as cópias:
# a VPS não guarda nenhuma credencial do lugar da cópia. Só arquivos cifrados (.dump.age) saem
# da VPS; se a última cópia da VPS não foi cifrada, nada é copiado e a saída é 2.
#
# Uso (cron diário na máquina da cópia, depois das 03:40 da VPS, por exemplo às 06:00):
#   bash copia-externa.sh --origem root@IP_DA_VPS:/opt/boramarca-backups/ --destino ~/backups-boramarca
#   bash copia-externa.sh ... --identidade ~/boramarca-backup.txt   # também abre o dump mais novo
#
# O que faz:
#   1. lê o ULTIMA_COPIA da origem e recusa cópia sem cifra (cifrado=nao);
#   2. copia só *.dump.age (o rsync não apaga nada no destino);
#   3. confere que cada arquivo no destino é um arquivo age (cabeçalho age-encryption.org/v1);
#   4. com --identidade, decifra o dump mais novo de cada banco e confere o cabeçalho PGDMP do
#      pg_dump (a chave privada nunca vai para a VPS);
#   5. apaga do destino as cópias com mais de 30 dias (a política de privacidade promete até 30);
#   6. grava na origem o recibo ULTIMA_COPIA_EXTERNA.
#
# Saída: 0 ok; 1 erro; 2 última cópia sem cifra (ponha a chave pública em chave-publica.age na VPS).
# Para SSH com porta ou chave próprias, use RSYNC_RSH (ex.: "ssh -p 2222 -i chave").
# DIAS_DESTINO muda a retenção do destino (padrão 30).
# =============================================================================
set -Eeuo pipefail
umask 077

log()  { printf '[copia-externa %s] %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$*"; }
fail() { log "ERRO: $*" >&2; exit "${2:-1}"; }

ORIGEM="" DESTINO="" IDENTIDADE=""
DIAS="${DIAS_DESTINO:-30}"
while (($#)); do
  case "$1" in
    --origem) ORIGEM="${2:-}"; shift 2 ;;
    --destino) DESTINO="${2:-}"; shift 2 ;;
    --identidade) IDENTIDADE="${2:-}"; shift 2 ;;
    *) fail "opção desconhecida: $1 (use --origem, --destino e, se quiser, --identidade)" ;;
  esac
done
[[ -n "$ORIGEM" && -n "$DESTINO" ]] || fail "informe --origem (pasta das cópias na VPS) e --destino (pasta local)"
[[ "$DIAS" =~ ^[0-9]+$ ]] || fail "DIAS_DESTINO precisa ser um número de dias"
ORIGEM="${ORIGEM%/}/"
command -v rsync >/dev/null 2>&1 || fail "rsync não instalado"
if [[ -n "$IDENTIDADE" ]]; then
  [[ -r "$IDENTIDADE" ]] || fail "não consigo ler a identidade age em $IDENTIDADE"
  command -v age >/dev/null 2>&1 || fail "age não instalado"
fi
mkdir -p "$DESTINO"
TEMP="$(mktemp -d)"
trap 'rm -rf -- "$TEMP"' EXIT

# 1. A última cópia da VPS foi cifrada?
rsync -q "${ORIGEM}ULTIMA_COPIA" "$TEMP/ULTIMA_COPIA" 2>/dev/null \
  || fail "não achei ULTIMA_COPIA em $ORIGEM (o backup.sh novo já rodou?)"
read -r DATA_COPIA _ <"$TEMP/ULTIMA_COPIA" || true
grep -q 'cifrado=sim' "$TEMP/ULTIMA_COPIA" \
  || fail "a última cópia ($DATA_COPIA) não está cifrada: ponha a chave pública do age em chave-publica.age na VPS. Nada foi copiado." 2

# 2. Só .dump.age, sem apagar nada no destino.
log "copiando de $ORIGEM para $DESTINO ..."
rsync -a --out-format='%n' --include='*.dump.age' --exclude='*' "$ORIGEM" "$DESTINO/" >"$TEMP/novos" \
  || fail "o rsync falhou"

# 3. Cada arquivo do destino é mesmo um arquivo age (um arquivo ruim de uma rodada anterior
#    continua barrando a cópia até alguém olhar).
novos="$(grep -c '\.dump\.age$' "$TEMP/novos" || true)"
while IFS= read -r -d '' arq; do
  [[ "$(head -c 21 -- "$arq")" == 'age-encryption.org/v1' ]] \
    || fail "$(basename "$arq") não é um arquivo age; confira a origem antes da próxima cópia"
done < <(find "$DESTINO" -maxdepth 1 -type f -name '*.dump.age' -print0)

# 4. A cópia abre com a chave do dono e é mesmo um pg_dump?
RESTAURA=nao_testado
if [[ -n "$IDENTIDADE" ]]; then
  for db in boramarca evolution; do
    mais_novo="$(find "$DESTINO" -maxdepth 1 -type f -name "$db-*.dump.age" | sort | tail -n 1)"
    [[ -n "$mais_novo" ]] || fail "nenhuma cópia cifrada de $db em $DESTINO"
    age -d -i "$IDENTIDADE" -o "$TEMP/dump" "$mais_novo" \
      || fail "a chave não abre $(basename "$mais_novo"): confira se é a privada da chave-publica.age"
    [[ "$(head -c 5 -- "$TEMP/dump")" == 'PGDMP' ]] \
      || fail "$(basename "$mais_novo") abre, mas não é um pg_dump -Fc"
    rm -f -- "$TEMP/dump"
    log "decifrado e conferido: $(basename "$mais_novo")"
  done
  RESTAURA=ok
fi

# 5. Retenção do destino: até $DIAS dias (só arquivos de cópia, pela data do arquivo). Se a VPS
#    parou de gerar cópias, nada é apagado: as antigas podem ser as únicas que restam.
recentes="$(find "$DESTINO" -maxdepth 1 -type f -name '*.dump.age' -mtime -2 | wc -l)"
(( recentes > 0 )) \
  || fail "a cópia mais nova no destino tem mais de 2 dias: o backup.sh da VPS parou? Nada foi apagado."
apagados="$(find "$DESTINO" -maxdepth 1 -type f -name '*.dump.age' -mtime +"$DIAS" -print -delete | wc -l)"
total="$(find "$DESTINO" -maxdepth 1 -type f -name '*.dump.age' | wc -l)"
log "arquivos novos: $novos; apagados por idade: $apagados; total no destino: $total"
(( total > 0 )) || fail "nenhum arquivo .dump.age no destino"

# 6. Recibo na origem: <data ISO> arquivos=<total> decifra=<ok|nao_testado>
printf '%s arquivos=%s decifra=%s\n' "$(date '+%Y-%m-%dT%H:%M:%S%:z')" "$total" "$RESTAURA" >"$TEMP/recibo"
rsync -q "$TEMP/recibo" "${ORIGEM}ULTIMA_COPIA_EXTERNA" \
  || fail "copiei, mas não consegui gravar o recibo ULTIMA_COPIA_EXTERNA na origem"
log "ok: cópia externa em dia (cópia da VPS de $DATA_COPIA)"
