#!/bin/bash
set -euo pipefail

# Use the runner's native PostgreSQL for the duration of this simulator session.
# The application and workers connect with the same separate roles as local.mjs.
pg_bin=$(pg_config --bindir 2>/dev/null || true)
if [[ ! -x "$pg_bin/initdb" ]]; then
  for formula in postgresql@17 postgresql@16 postgresql@18 postgresql@15; do
    candidate=$(brew --prefix "$formula" 2>/dev/null || true)
    if [[ -x "$candidate/bin/initdb" ]]; then pg_bin="$candidate/bin"; break; fi
  done
fi
if [[ ! -x "$pg_bin/initdb" ]]; then
  brew install postgresql@17
  pg_bin="$(brew --prefix postgresql@17)/bin"
fi

dir=$(mktemp -d "$RUNNER_TEMP/arena-ios-pg.XXXXXX")
port=55432
pg_started=0
children=()
cleanup() {
  for pid in "${children[@]:-}"; do
    if [[ -n "$pid" ]]; then kill -TERM "$pid" 2>/dev/null || true; fi
  done
  for pid in "${children[@]:-}"; do
    if [[ -n "$pid" ]]; then wait "$pid" 2>/dev/null || true; fi
  done
  if [[ "$pg_started" = 1 ]]; then "$pg_bin/pg_ctl" -D "$dir/data" -m fast -w stop || true; fi
  if [[ -f "$dir/postgres.log" ]]; then
    awk '$1 ~ /^[A-Z0-9]{5}$/ && $2 ~ /^(ERROR|FATAL|PANIC):$/ {print "postgres", $2, $1}' "$dir/postgres.log"
  fi
}
trap cleanup EXIT
trap 'exit 1' TERM INT
umask 077
password=$(openssl rand -hex 24)
printf '%s\n' "$password" > "$dir/password"
"$pg_bin/initdb" -D "$dir/data" -U arena_ios_admin --encoding=UTF8 --locale=C --auth=scram-sha-256 --pwfile="$dir/password" >/dev/null
rm "$dir/password"
"$pg_bin/pg_ctl" -D "$dir/data" -l "$dir/postgres.log" -w start \
  -o "-h 127.0.0.1 -p $port -k '$dir' -c jit=off -c shared_buffers=32MB -c log_line_prefix='%e ' -c log_error_verbosity=terse -c log_min_error_statement=panic" >/dev/null
pg_started=1
db_url() { printf 'postgres://%s:%s@127.0.0.1:%s/postgres' "$1" "$password" "$port"; }
PGPASSWORD="$password" "$pg_bin/psql" -X -h 127.0.0.1 -p "$port" -U arena_ios_admin -d postgres --set=ON_ERROR_STOP=1 --set=pw="$password" >/dev/null <<'SQL'
CREATE ROLE arena_api NOLOGIN;
CREATE ROLE arena_worker NOLOGIN;
CREATE ROLE demo_api LOGIN PASSWORD :'pw' IN ROLE arena_api;
CREATE ROLE demo_worker LOGIN PASSWORD :'pw' IN ROLE arena_worker;
SQL
DATABASE_URL="$(db_url arena_ios_admin)" node src/migrate.mjs --roles
export ARENA_DEV=1 PUBLIC_ORIGIN=http://127.0.0.1:4174 PORT=4174
for worker in worker video-worker; do
  DATABASE_URL="$(db_url demo_worker)" node "src/$worker.mjs" &
  children+=("$!")
done
DATABASE_URL="$(db_url demo_api)" node test/ios-safari-host.mjs > "$RUNNER_TEMP/safari-ios.log" 2>&1 &
harness=$!
children+=("$harness")
wait "$harness"
