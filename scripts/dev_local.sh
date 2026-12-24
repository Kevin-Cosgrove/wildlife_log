#!/usr/bin/env bash
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"

if [[ ! -f frontend/.env.local ]]; then
  cat > frontend/.env.local <<'EOF'
VITE_AWS_REGION=us-east-1
VITE_API_ENDPOINT=http://127.0.0.1:8787
VITE_LOCAL_AUTH=true
EOF
fi

backend/.venv/bin/python scripts/local_server.py --host 127.0.0.1 --port 8787 "$@" &
BACK_PID=$!

cleanup() {
  kill "$BACK_PID" 2>/dev/null || true
}
trap cleanup EXIT INT TERM

for _ in $(seq 1 40); do
  if curl -sf http://127.0.0.1:8787/__local/health >/dev/null 2>&1; then
    break
  fi
  sleep 0.25
done

echo "Starting Vite frontend at http://127.0.0.1:5173 ..."
npm --prefix frontend run dev -- --host 127.0.0.1 --port 5173 --strictPort
