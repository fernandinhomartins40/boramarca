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
confere "sem chave gera os dois .dump" '[ "$(ls "$B"/*.dump | wc -l)" = 2 ]'
confere "sem chave o recibo diz cifrado=nao" 'grep -q "arquivos=2 cifrado=nao" "$B/ULTIMA_COPIA"'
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
  confere "com chave gera os dois .dump.age" '[ "$(ls "$B"/*.dump.age | wc -l)" = 2 ]'
  confere "com chave não fica .dump sem cifra" '[ -z "$(find "$B" -name "*.dump")" ]'
  confere "o .dump.age abre com a chave privada" 'age -d -i "$T/id.txt" "$B"/evolution-*.dump.age | grep -q "PGDMP dados fictícios de evolution"'
  confere "com chave o recibo diz cifrado=sim" 'grep -q "cifrado=sim" "$B/ULTIMA_COPIA"'

  B="$T/b5"; mkdir -p "$B"; echo "$PUB" >"$B/chave-publica.age"
  BACKUP_DIR="$B" DUMP_CMD="$T/dump-falso" sh "$DIR/backup.sh" >/dev/null
  confere "lê a chave de chave-publica.age" '[ "$(ls "$B"/*.dump.age | wc -l)" = 2 ]'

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
  confere "copia os dois .dump.age" '[ "$(ls "$D"/*.dump.age | wc -l)" = 2 ]'
  confere "só .dump.age sai da VPS" '[ ! -e "$D/segredo.env" ] && [ ! -e "$D/ULTIMA_COPIA" ]'
  confere "grava o recibo na origem com decifra=ok" 'grep -q "arquivos=2 decifra=ok" "$O/ULTIMA_COPIA_EXTERNA"'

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
  confere "sem cópia recente não apaga nada" '[ "$(ls "$D2"/*.dump.age | wc -l)" = 2 ]'

  echo "isto não é age" >"$D/boramarca-20991231-0340.dump.age"
  bash "$DIR/copia-externa.sh" --origem "$O" --destino "$D" >/dev/null 2>&1
  r=$?
  confere "arquivo que não é age no destino sai com erro" '[ $r -eq 1 ]'
  rm -f "$D/boramarca-20991231-0340.dump.age"

  echo "sem PGDMP" | age -r "$PUB" -o "$O/evolution-20991231-0340.dump.age"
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

echo
echo "resultado: $ok ok, $falhas falhas, $pulados pulados"
[ "$falhas" -eq 0 ]
