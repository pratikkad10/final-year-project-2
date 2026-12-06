#!/bin/sh
set -eu

if [ "${RUN_MIGRATIONS_ON_BOOT:-false}" = "true" ] && [ -n "${DATABASE_URL:-}" ]; then
  if [ -n "${DIRECT_DATABASE_URL:-}" ]; then
    MIGRATE_DATABASE_URL="$DIRECT_DATABASE_URL"
  else
    MIGRATE_DATABASE_URL="$(node -e '
      const raw = process.env.DATABASE_URL || "";
      if (!raw) process.exit(0);
      try {
        const u = new URL(raw);
        u.hostname = u.hostname.replace("-pooler.", ".");
        process.stdout.write(u.toString());
      } catch {
        process.stdout.write(raw);
      }
    ')"
  fi

  echo "Applying Prisma database migrations..."
  DATABASE_URL="$MIGRATE_DATABASE_URL" node /app/node_modules/prisma/build/index.js migrate deploy --schema=/app/apps/backend/prisma/schema.prisma
fi

echo "Starting internal AI service on 127.0.0.1:8001..."
cd /app/services/ai-service
AI_SERVICE_HOST=127.0.0.1 AI_SERVICE_PORT=8001 /app/ai-venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8001 &
AI_PID=$!

i=0
while [ "$i" -lt 30 ]; do
  if ! kill -0 "$AI_PID" 2>/dev/null; then
    wait "$AI_PID" || STATUS=$?
    echo "AI service exited during startup with status ${STATUS:-1}" >&2
    exit "${STATUS:-1}"
  fi
  if /app/ai-venv/bin/python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8001/health', timeout=1)" >/dev/null 2>&1; then
    break
  fi
  i=$((i + 1))
  sleep 0.5
done

echo "Starting backend API, frontend SPA server, and in-process worker..."
cd /app/apps/backend
node dist/server.js &
NODE_PID=$!

cleanup() {
  kill -TERM "$NODE_PID" "$AI_PID" 2>/dev/null || true
  wait "$NODE_PID" 2>/dev/null || true
  wait "$AI_PID" 2>/dev/null || true
}
trap cleanup INT TERM

while kill -0 "$NODE_PID" 2>/dev/null && kill -0 "$AI_PID" 2>/dev/null; do
  sleep 2
done

STATUS=0
if ! kill -0 "$NODE_PID" 2>/dev/null; then
  wait "$NODE_PID" || STATUS=$?
  echo "Backend process exited with status $STATUS" >&2
else
  wait "$AI_PID" || STATUS=$?
  echo "AI service process exited with status $STATUS" >&2
fi

cleanup
exit "${STATUS:-1}"
