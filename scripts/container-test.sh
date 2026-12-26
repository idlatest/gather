#!/bin/sh
# Isolated BuildKit target. All services use loopback and all test inputs are synthetic.
set -eu
umask 077
dir=$(mktemp -d)
for bin in /usr/lib/postgresql/*/bin; do [ -x "$bin/initdb" ] && break; done
cleanup() {
  if [ -f "$dir/redis.pid" ]; then kill "$(cat "$dir/redis.pid")" || true; fi
  if [ -f "$dir/pg/postmaster.pid" ]; then "$bin/pg_ctl" -D "$dir/pg" -m fast -w stop; fi
  rm -rf "$dir"
}
trap cleanup EXIT
password() {
  node -e "process.stdout.write(require('node:crypto').randomBytes(24).toString('hex'))"
}

pg_password=$(password)
printf '%s\n' "$pg_password" > "$dir/password"
"$bin/initdb" -D "$dir/pg" --no-locale --encoding=UTF8 -U postgres \
  --auth-local=trust --auth-host=scram-sha-256 --pwfile="$dir/password" >/dev/null
"$bin/pg_ctl" -D "$dir/pg" -l "$dir/pg.log" -o "-h 127.0.0.1 -k $dir" -w start
export PGHOST="$dir" PGUSER=postgres PGDATABASE=gather
createdb gather
GATHER_DB_PASSWORD=$(password)
export GATHER_DB_PASSWORD
psql -X -f scripts/init-postgres.sql
schema=$(PGPASSWORD="$GATHER_DB_PASSWORD" psql -h 127.0.0.1 -U gather_app -Atqc 'select current_schema()')
test "$schema" = gather
# Check the documented restore sequence in a separate, empty database.
psql -v ON_ERROR_STOP=1 -c 'SET ROLE gather_app; CREATE TABLE gather.rehearsal (n integer); INSERT INTO gather.rehearsal VALUES (7);'
pg_dump -Fc --schema=gather --no-privileges > "$dir/check.dump"
createdb rehearsal
psql -d rehearsal -v ON_ERROR_STOP=1 -c 'CREATE SCHEMA gather AUTHORIZATION gather_app;'
pg_restore --single-transaction --no-owner --no-privileges --role=gather_app \
  --schema=gather -d rehearsal < "$dir/check.dump"
test "$(psql -d rehearsal -Atqc 'SELECT n FROM gather.rehearsal')" = 7
export TEST_DATABASE_URL="postgresql://postgres:$pg_password@127.0.0.1:5432/gather"

REDISCLI_AUTH=$(password)
export REDISCLI_AUTH
printf 'requirepass %s\n' "$REDISCLI_AUTH" > "$dir/redis.conf"
redis-server "$dir/redis.conf" --bind 127.0.0.1 --daemonize yes --dir "$dir" \
  --logfile "$dir/redis.log" --pidfile "$dir/redis.pid"
for attempt in 1 2 3 4 5; do
  if redis-cli ping 2>/dev/null | grep -qx PONG; then break; fi
  sleep 1
done
redis-cli ping | grep -qx PONG
export TEST_REDIS_URL="redis://:$REDISCLI_AUTH@127.0.0.1:6379/0"

npm run typecheck
npm test

npm run pilot
