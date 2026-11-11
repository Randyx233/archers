#!/usr/bin/env bash
set -euo pipefail

HOST="${DEPLOY_HOST:-us1-west-ovh}"
REMOTE_BASE="/home/ubuntu/projects/games"
REMOTE_DIR="$REMOTE_BASE/archers"
PORT="8201"

echo ">>> [1/5] Building client + server locally"
npm run typecheck
npm test
npm run build

echo ">>> [2/5] Syncing files to $HOST:$REMOTE_DIR"
ssh "$HOST" "mkdir -p $REMOTE_DIR $REMOTE_BASE/portal"
rsync -az --delete \
  --exclude node_modules \
  --exclude .git \
  package.json package-lock.json dist dist-server deploy \
  "$HOST:$REMOTE_DIR/"
rsync -az deploy/portal/ "$HOST:$REMOTE_BASE/portal/"

echo ">>> [3/5] Installing production dependencies on $HOST"
ssh "$HOST" "cd $REMOTE_DIR && npm ci --omit=dev --no-audit --no-fund"

echo ">>> [4/5] Installing & restarting archers.service (port $PORT)"
ssh "$HOST" "sudo cp $REMOTE_DIR/deploy/archers.service /etc/systemd/system/archers.service && \
  sudo systemctl daemon-reload && \
  sudo systemctl enable --now archers.service && \
  sudo systemctl restart archers.service && \
  sleep 2 && \
  curl -fsS http://127.0.0.1:$PORT/health"
echo ""

echo ">>> [5/5] Updating Caddy configuration for game.pennyseed.app/archers"
ssh "$HOST" "sudo mkdir -p /etc/caddy/games && \
  sudo cp $REMOTE_DIR/deploy/archers.caddy /etc/caddy/games/archers.caddy && \
  sudo cp /etc/caddy/Caddyfile /etc/caddy/Caddyfile.bak.\$(date +%Y%m%d%H%M%S)"

ssh "$HOST" "sudo python3 - <<'PY'
from pathlib import Path
p = Path('/etc/caddy/Caddyfile')
text = p.read_text()
block = Path('$REMOTE_DIR/deploy/games.caddy').read_text().strip()
marker = 'game.pennyseed.app {'
if marker not in text:
    p.write_text(text.rstrip() + '\n\n' + block + '\n')
PY
sudo caddy validate --config /etc/caddy/Caddyfile && sudo systemctl reload caddy"

echo ">>> Deployed! Visit https://game.pennyseed.app/archers/"
