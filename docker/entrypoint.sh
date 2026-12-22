#!/bin/sh
# Minimal supervisor: API + storefront SSR + admin static files.
# If any process exits, the container exits so the orchestrator restarts it.
set -e
node apps/api/dist/main.js &
API_PID=$!
PORT=3000 node apps/storefront/.output/server/index.mjs &
WEB_PID=$!
# Admin is a static SPA; serve with a tiny node static server if present.
if [ -d apps/admin/dist ]; then
  npx --yes serve -s apps/admin/dist -l 5173 &
  ADMIN_PID=$!
fi
trap 'kill $API_PID $WEB_PID ${ADMIN_PID:-} 2>/dev/null || true' TERM INT
wait -n $API_PID $WEB_PID ${ADMIN_PID:-}
exit $?
