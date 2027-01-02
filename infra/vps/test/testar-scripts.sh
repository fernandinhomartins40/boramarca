#!/usr/bin/env bash
# shellcheck disable=SC2034  # r é lido dentro do eval de confere
# Testes dos scripts da VPS (backup.sh, copia-externa.sh, logs-30-dias.sh) com dados fictícios,
# sem Docker nem Postgres. Roda no CI (ci.yml) e localmente: bash infra/vps/test/testar-scripts.sh
# Sem o age instalado, os testes que cifram são pulados com um aviso.
set -uo pipefail
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
T="$(mktemp -d)"
trap 'rm -rf -- "$T"' EXIT
falhas=0 ok=0 pulados=0
passa() { ok=$((ok + 1)); echo "  ok - $1"; }
falha() { falhas=$((falhas + 1)); echo "  FALHOU - $1"; }
confere() { if eval "$2"; then passa "$1"; else falha "$1"; fi; }
pula() { pulados=$((pulados + 1)); echo "  pulado - $1"; }

# dump falso: o pg_dump -Fc começa com PGDMP
cat >"$T/dump-falso" <<'X'
#!/bin/sh
printf 'PGDMP dados fictícios de %s\n' "$1"
X
cat >"$T/dump-quebrado" <<'X'
#!/bin/sh
echo "pg_dump: conexão recusada" >&2; exit 1
X
chmod +x "$T/dump-falso" "$T/dump-quebrado"

tem_age=0
if command -v age >/dev/null && command -v age-keygen >/dev/null; then
  tem_age=1
  age-keygen -o "$T/id.txt" 2>/dev/null
  PUB="$(age-keygen -y "$T/id.txt")"
  age-keygen -o "$T/outra.txt" 2>/dev/null
else
  echo "AVISO: age não instalado; testes com cifra pulados"
fi

echo "backup.sh"
B="$T/b1"
BACKUP_DIR="$B" DUMP_CMD="$T/dump-falso" sh "$DIR/backup.sh" >/dev/null
confere "sem chave gera o .dump" '[ "$(ls "$B"/*.dump | wc -l)" = 1 ]'
confere "sem chave o recibo diz cifrado=nao" 'grep -q "arquivos=1 cifrado=nao" "$B/ULTIMA_COPIA"'
confere "o dump tem o conteúdo do pg_dump" 'grep -q "PGDMP dados fictícios de boramarca" "$B"/boramarca-*.dump'
confere "arquivos só do dono (umask 077)" '[ "$(stat -c %a "$B"/boramarca-*.dump)" = 600 ]'

B="$T/b2"; mkdir -p "$B"
touch -d '20 days ago' "$B/boramarca-20200101-0340.dump"
touch -d '10 days ago' "$B/boramarca-20200111-0340.dump"
touch -d '20 days ago' "$B/outro-arquivo.txt"
BACKUP_DIR="$B" DUMP_CMD="$T/dump-falso" sh "$DIR/backup.sh" >/dev/null
confere "apaga cópia com mais de 14 dias" '[ ! -e "$B/boramarca-20200101-0340.dump" ]'
confere "mantém cópia de 10 dias" '[ -e "$B/boramarca-20200111-0340.dump" ]'
confere "não apaga o que não é cópia" '[ -e "$B/outro-arquivo.txt" ]'

B="$T/b3"
BACKUP_DIR="$B" BACKUP_CHAVE_PUBLICA="age1invalida" DUMP_CMD="$T/dump-falso" sh "$DIR/backup.sh" >/dev/null 2>&1
r=$?
confere "chave inválida sai com erro" '[ $r -ne 0 ]'

if [ "$tem_age" = 1 ]; then
  B="$T/b4"
  BACKUP_DIR="$B" BACKUP_CHAVE_PUBLICA="$PUB" DUMP_CMD="$T/dump-falso" sh "$DIR/backup.sh" >/dev/null
  confere "com chave gera o .dump.age" '[ "$(ls "$B"/*.dump.age | wc -l)" = 1 ]'
  confere "com chave não fica .dump sem cifra" '[ -z "$(find "$B" -name "*.dump")" ]'
  confere "o .dump.age abre com a chave privada" 'age -d -i "$T/id.txt" "$B"/boramarca-*.dump.age | grep -q "PGDMP dados fictícios de boramarca"'
  confere "com chave o recibo diz cifrado=sim" 'grep -q "cifrado=sim" "$B/ULTIMA_COPIA"'

  B="$T/b5"; mkdir -p "$B"; echo "$PUB" >"$B/chave-publica.age"
  BACKUP_DIR="$B" DUMP_CMD="$T/dump-falso" sh "$DIR/backup.sh" >/dev/null
  confere "lê a chave de chave-publica.age" '[ "$(ls "$B"/*.dump.age | wc -l)" = 1 ]'

  B="$T/b6"
  BACKUP_DIR="$B" BACKUP_CHAVE_PUBLICA="$PUB" DUMP_CMD="$T/dump-quebrado" sh "$DIR/backup.sh" >/dev/null 2>&1
  r=$?
  confere "pg_dump que falha com cifra sai com erro" '[ $r -ne 0 ]'
  confere "pg_dump que falha não deixa .dump.age" '[ -z "$(find "$B" -name "*.dump.age*")" ]'
else
  pula "backup cifrado (sem age)"
fi

echo "copia-externa.sh"
if [ "$tem_age" = 1 ]; then
  O="$T/origem"; D="$T/destino"
  BACKUP_DIR="$O" DUMP_CMD="$T/dump-falso" sh "$DIR/backup.sh" >/dev/null
  bash "$DIR/copia-externa.sh" --origem "$O" --destino "$D" >/dev/null 2>&1
  r=$?
  confere "cópia sem cifra na origem sai com 2" '[ $r -eq 2 ]'
  confere "cópia sem cifra não copia nada" '[ -z "$(find "$D" -type f 2>/dev/null)" ]'

  rm -rf "$O" "$D"
  BACKUP_DIR="$O" BACKUP_CHAVE_PUBLICA="$PUB" DUMP_CMD="$T/dump-falso" sh "$DIR/backup.sh" >/dev/null
  echo "não deve sair" >"$O/segredo.env"
  bash "$DIR/copia-externa.sh" --origem "$O" --destino "$D" --identidade "$T/id.txt" >/dev/null 2>&1
  r=$?
  confere "cópia cifrada com a chave certa sai com 0" '[ $r -eq 0 ]'
  confere "copia o .dump.age" '[ "$(ls "$D"/*.dump.age | wc -l)" = 1 ]'
  confere "só .dump.age sai da VPS" '[ ! -e "$D/segredo.env" ] && [ ! -e "$D/ULTIMA_COPIA" ]'
  confere "grava o recibo na origem com decifra=ok" 'grep -q "arquivos=1 decifra=ok" "$O/ULTIMA_COPIA_EXTERNA"'

  bash "$DIR/copia-externa.sh" --origem "$O" --destino "$D" --identidade "$T/outra.txt" >/dev/null 2>&1
  r=$?
  confere "chave errada sai com erro" '[ $r -eq 1 ]'

  # retenção do destino: até 30 dias, mas só quando há cópia recente
  cp "$(ls "$D"/boramarca-*.dump.age | tail -1)" "$D/boramarca-20200101-0340.dump.age"
  touch -d '40 days ago' "$D/boramarca-20200101-0340.dump.age"
  bash "$DIR/copia-externa.sh" --origem "$O" --destino "$D" >/dev/null 2>&1
  confere "apaga do destino cópia com mais de 30 dias" '[ ! -e "$D/boramarca-20200101-0340.dump.age" ]'

  D2="$T/destino-parado"; mkdir -p "$D2"
  cp "$O"/*.dump.age "$D2/"; touch -d '40 days ago' "$D2"/*.dump.age
  O2="$T/origem-parada"; mkdir -p "$O2"; cp "$O/ULTIMA_COPIA" "$O2/"
  bash "$DIR/copia-externa.sh" --origem "$O2" --destino "$D2" >/dev/null 2>&1
  r=$?
  confere "sem cópia recente sai com erro" '[ $r -eq 1 ]'
  confere "sem cópia recente não apaga nada" '[ "$(ls "$D2"/*.dump.age | wc -l)" = 1 ]'

  echo "isto não é age" >"$D/boramarca-20991231-0340.dump.age"
  bash "$DIR/copia-externa.sh" --origem "$O" --destino "$D" >/dev/null 2>&1
  r=$?
  confere "arquivo que não é age no destino sai com erro" '[ $r -eq 1 ]'
  rm -f "$D/boramarca-20991231-0340.dump.age"

  echo "sem PGDMP" | age -r "$PUB" -o "$O/boramarca-20991231-0340.dump.age"
  bash "$DIR/copia-externa.sh" --origem "$O" --destino "$D" --identidade "$T/id.txt" >/dev/null 2>&1
  r=$?
  confere "arquivo que abre mas não é pg_dump sai com erro" '[ $r -eq 1 ]'
else
  pula "cópia externa (sem age)"
fi

echo "logs-30-dias.sh"
L="$T/containers"; mkdir -p "$L/aaa" "$L/bbb" "$L/outro"
echo '{"log":"linha fictícia\n"}' >"$L/aaa/aaa-json.log"
: >"$L/bbb/bbb-json.log"
touch -d '31 days ago' "$L/aaa/aaa-json.log.1"
touch -d '5 days ago' "$L/aaa/aaa-json.log.2"
touch -d '40 days ago' "$L/aaa/aaa-json.log.20200101-032000.gz"
touch -d '40 days ago' "$L/outro/outro-json.log.1"
LOG_PATHS="$L/aaa/aaa-json.log $L/bbb/bbb-json.log $L/sumiu/sumiu-json.log" bash "$DIR/logs-30-dias.sh" >"$T/saida-logs"
r=$?
confere "sai com 0" '[ $r -eq 0 ]'
confere "guarda o dia em .gz" '[ "$(ls "$L"/aaa/aaa-json.log.*.gz | wc -l)" = 1 ] && zcat "$L"/aaa/aaa-json.log.*.gz | grep -q "linha fictícia"'
confere "esvazia o arquivo ativo sem apagar" '[ -e "$L/aaa/aaa-json.log" ] && [ ! -s "$L/aaa/aaa-json.log" ]'
confere "log vazio não gera .gz" '[ -z "$(find "$L/bbb" -name "*.gz")" ]'
confere "apaga girados com mais de 30 dias" '[ ! -e "$L/aaa/aaa-json.log.1" ]'
confere "mantém girados recentes" '[ -e "$L/aaa/aaa-json.log.2" ]'
confere "não toca em contêiner de outro projeto" '[ -e "$L/outro/outro-json.log.1" ]'
confere "resume na saída" 'grep -q "girados=1 apagados=2" "$T/saida-logs"'

echo "boramarca-deploy (simulação de deploy e rollback)"
DEPLOY_APP="$T/deploy-app"
DEPLOY_BIN="$T/deploy-bin"
mkdir -p "$DEPLOY_APP/infra" "$DEPLOY_BIN"
SHA_ANT="1111111111111111111111111111111111111111"
SHA_NOVO="2222222222222222222222222222222222222222"
SHA_QUEBRADO="3333333333333333333333333333333333333333"
SHA_VELHO="0000000000000000000000000000000000000000"
MOTOR_NOVO="4444444444444444444444444444444444444444"
MOTOR_VELHO="5555555555555555555555555555555555555555"

cat >"$DEPLOY_BIN/git" <<'X'
#!/usr/bin/env bash
echo "git $*" >> "$FAKE_STATE/git.log"
# versão da pasta apps/motor: a release antiga (antes do motor próprio) não tem a pasta
case "$*" in
  rev-parse*"${SHA_NOVO}:apps/motor") echo "$MOTOR_NOVO" ;;
  rev-parse*) exit 1 ;;
esac
exit 0
X
cat >"$DEPLOY_BIN/docker" <<'X'
#!/usr/bin/env bash
case "${1:-}" in
  login)
    cat >/dev/null
    exit 0
    ;;
  images)
    if [ "${2:-}" = "-q" ]; then
      echo "fake-whisper-img"
      exit 0
    fi
    printf '%s\n' \
      "ghcr.io/fernandinhomartins40/boramarca-api:latest" \
      "ghcr.io/fernandinhomartins40/boramarca-api:${SHA_ANT}" \
      "ghcr.io/fernandinhomartins40/boramarca-api:${SHA_NOVO}" \
      "ghcr.io/fernandinhomartins40/boramarca-api:${SHA_VELHO}" \
      "ghcr.io/fernandinhomartins40/boramarca-motor:${MOTOR_NOVO}" \
      "ghcr.io/fernandinhomartins40/boramarca-motor:${MOTOR_VELHO}"
    exit 0
    ;;
  rmi)
    shift
    printf '%s\n' "$@" >> "$FAKE_STATE/rmi.log"
    exit 0
    ;;
  compose)
    for arg in "$@"; do
      case "$arg" in
        config)
          printf '%s\n' web api migrate postgres redis motor whisper
          exit 0
          ;;
        pull)
          echo "compose ${*: -7}" >> "$FAKE_STATE/docker.log"
          [ "${FAKE_PULL_FAIL:-0}" = 1 ] && exit 1
          exit 0
          ;;
        up)
          cur=$(grep -E '^RELEASE=' "$APP_DIR/infra/.env.prod" | tail -1 | cut -d= -f2-)
          echo "compose up $cur" >> "$FAKE_STATE/docker.log"
          if [ -n "${FAKE_UP_FAIL_RELEASE:-}" ] && [ "$cur" = "$FAKE_UP_FAIL_RELEASE" ]; then
            exit 1
          fi
          echo "$cur" > "$FAKE_STATE/running_release"
          exit 0
          ;;
        ps|logs)
          exit 0
          ;;
      esac
    done
    exit 0
    ;;
esac
exit 0
X
cat >"$DEPLOY_BIN/curl" <<'X'
#!/usr/bin/env bash
cur=$(cat "$FAKE_STATE/running_release" 2>/dev/null || true)
if [ -n "${FAKE_UNHEALTHY_RELEASE:-}" ] && [ "$cur" = "$FAKE_UNHEALTHY_RELEASE" ]; then
  exit 22
fi
echo '{"status":"ok"}'
exit 0
X
if ! command -v flock >/dev/null 2>&1; then
  cat >"$DEPLOY_BIN/flock" <<'X'
#!/usr/bin/env bash
exit 0
X
  chmod +x "$DEPLOY_BIN/flock"
fi
chmod +x "$DEPLOY_BIN/git" "$DEPLOY_BIN/docker" "$DEPLOY_BIN/curl"

rodar_deploy() {
  local sha="$1"
  printf '%s\n%s\n%s\n%s\n' "$sha" "octocat" "ghp_fake_token" "" \
    | PATH="$DEPLOY_BIN:$PATH" \
      APP_DIR="$DEPLOY_APP" \
      LOCK_FILE="$T/deploy.lock" \
      HEALTH_ATTEMPTS=2 \
      HEALTH_SLEEP=0 \
      PULL_ATTEMPTS=1 \
      PULL_SLEEP=0 \
      SKIP_WHISPER_PULL=1 \
      FAKE_STATE="$T/deploy-state" \
      SHA_ANT="$SHA_ANT" \
      SHA_NOVO="$SHA_NOVO" \
      SHA_VELHO="$SHA_VELHO" \
      MOTOR_NOVO="$MOTOR_NOVO" \
      MOTOR_VELHO="$MOTOR_VELHO" \
      bash "$DIR/boramarca-deploy"
}

mkdir -p "$T/deploy-state"
printf 'RELEASE=%s\nWEB_PORT=3150\nAPI_PORT=3151\n' "$SHA_ANT" >"$DEPLOY_APP/infra/.env.prod"
echo "$SHA_ANT" >"$T/deploy-state/running_release"

rodar_deploy "nao-e-um-sha" >"$T/deploy-invalid.out" 2>&1
r=$?
confere "rejeita RELEASE inválida" '[ $r -ne 0 ]'

rodar_deploy "$SHA_NOVO" >"$T/deploy-ok.out" 2>&1
r=$?
confere "deploy ok sai com 0" '[ $r -eq 0 ]'
confere "imprime RELEASE_ANTERIOR para o deploy.yml" 'grep -q "^RELEASE_ANTERIOR=${SHA_ANT}$" "$T/deploy-ok.out"'
confere "atualiza RELEASE no .env.prod" 'grep -q "^RELEASE=${SHA_NOVO}$" "$DEPLOY_APP/infra/.env.prod"'
confere "remove imagem antiga mantendo atual e anterior" 'grep -q ":${SHA_VELHO}$" "$T/deploy-state/rmi.log" && ! grep -q ":${SHA_ANT}$" "$T/deploy-state/rmi.log" && ! grep -q ":${SHA_NOVO}$" "$T/deploy-state/rmi.log"'
confere "grava a versão do motor no .env.prod" 'grep -q "^MOTOR_TAG=${MOTOR_NOVO}$" "$DEPLOY_APP/infra/.env.prod"'
confere "baixa o motor e deixa o whisper de fora" 'grep -q "^compose pull web api migrate postgres redis motor$" "$T/deploy-state/docker.log"'
confere "limpa motor antigo e mantém o atual" 'grep -q ":${MOTOR_VELHO}$" "$T/deploy-state/rmi.log" && ! grep -q ":${MOTOR_NOVO}$" "$T/deploy-state/rmi.log"'

# Simulação 1: healthcheck local falha -> rollback automático dentro do boramarca-deploy
: >"$T/deploy-state/git.log"
printf 'RELEASE=%s\nWEB_PORT=3150\nAPI_PORT=3151\n' "$SHA_ANT" >"$DEPLOY_APP/infra/.env.prod"
echo "$SHA_ANT" >"$T/deploy-state/running_release"
FAKE_UNHEALTHY_RELEASE="$SHA_QUEBRADO" rodar_deploy "$SHA_QUEBRADO" >"$T/deploy-rb-health.out" 2>&1
r=$?
confere "healthcheck local falha sai com erro" '[ $r -ne 0 ]'
confere "rollback local restaura RELEASE anterior no .env.prod" 'grep -q "^RELEASE=${SHA_ANT}$" "$DEPLOY_APP/infra/.env.prod"'
confere "rollback local volta o serviço para a release anterior" '[ "$(cat "$T/deploy-state/running_release")" = "$SHA_ANT" ]'
confere "rollback local faz git reset para a release anterior" 'grep -q "git reset --hard ${SHA_ANT}" "$T/deploy-state/git.log"'

# Simulação 2: docker compose up falha -> rollback automático dentro do boramarca-deploy
printf 'RELEASE=%s\nWEB_PORT=3150\nAPI_PORT=3151\n' "$SHA_ANT" >"$DEPLOY_APP/infra/.env.prod"
echo "$SHA_ANT" >"$T/deploy-state/running_release"
FAKE_UP_FAIL_RELEASE="$SHA_QUEBRADO" rodar_deploy "$SHA_QUEBRADO" >"$T/deploy-rb-up.out" 2>&1
r=$?
confere "compose up falha sai com erro e restaura RELEASE anterior" '[ $r -ne 0 ] && grep -q "^RELEASE=${SHA_ANT}$" "$DEPLOY_APP/infra/.env.prod" && [ "$(cat "$T/deploy-state/running_release")" = "$SHA_ANT" ]'

# Simulação 3: falha no HTTPS externo após deploy local ok -> deploy.yml captura RELEASE_ANTERIOR e chama boramarca-deploy com ela
printf 'RELEASE=%s\nWEB_PORT=3150\nAPI_PORT=3151\n' "$SHA_ANT" >"$DEPLOY_APP/infra/.env.prod"
echo "$SHA_ANT" >"$T/deploy-state/running_release"
rodar_deploy "$SHA_NOVO" >"$T/deploy-https-step1.out" 2>&1
PREV_CAPTURED=$(grep -E '^RELEASE_ANTERIOR=[0-9a-f]{40}$' "$T/deploy-https-step1.out" | tail -1 | cut -d= -f2 || true)
rodar_deploy "$PREV_CAPTURED" >"$T/deploy-https-rollback.out" 2>&1
r=$?
confere "rollback do deploy.yml via RELEASE_ANTERIOR restaura versão anterior" '[ $r -eq 0 ] && [ "$PREV_CAPTURED" = "$SHA_ANT" ] && grep -q "^RELEASE=${SHA_ANT}$" "$DEPLOY_APP/infra/.env.prod" && [ "$(cat "$T/deploy-state/running_release")" = "$SHA_ANT" ]'

echo
echo "resultado: $ok ok, $falhas falhas, $pulados pulados"
[ "$falhas" -eq 0 ]
