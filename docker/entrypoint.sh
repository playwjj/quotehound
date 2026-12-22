#!/bin/sh
# Minimal supervisor: migrate, then API + storefront SSR + admin static.
# If any process exits, the container exits so the orchestrator restarts it.
set -e

# Auto-migrate on start (idempotent; Kysely tracks applied migrations).
# Retry while MariaDB comes up (compose healthcheck usually covers this,
# plain `docker run` does not).
attempt=0
until node apps/api/dist/db/migrate.js; do
  attempt=$((attempt + 1))
  if [ "$attempt" -ge 30 ]; then
    echo "migration failed after 30 attempts" >&2
    exit 1
  fi
  echo "waiting for database... ($attempt)"
  sleep 2
done

node apps/api/dist/main.js &
API_PID=$!
PORT=3000 node apps/storefront/.output/server/index.mjs &
WEB_PID=$!
node docker/serve-admin.mjs apps/admin/dist 5173 &
ADMIN_PID=$!

trap 'kill $API_PID $WEB_PID $ADMIN_PID 2>/dev/null || true' TERM INT

# POSIX poll loop instead of `wait -n` (not available in Alpine ash).
while kill -0 $API_PID 2>/dev/null && kill -0 $WEB_PID 2>/dev/null && kill -0 $ADMIN_PID 2>/dev/null; do
  sleep 2
done
echo "a process exited, shutting down" >&2
kill $API_PID $WEB_PID $ADMIN_PID 2>/dev/null || true
exit 1
