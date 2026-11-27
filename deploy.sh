#!/usr/bin/env bash
# Deploy TVX from this Mac to the Chromebook and (re)start the server.
#   ./deploy.sh              deploy + restart the server
#   ./deploy.sh --autostart  same, and install it as a systemd user service on the
#                            Chromebook so it starts by itself whenever Linux starts
#                            (remove later: ssh tvx systemctl --user disable --now tvx)
# Uses the `tvx` host from ~/.ssh/config. If the Chromebook's IP changes (another
# Wi-Fi, a phone hotspot), update its HostName there; nothing in TVX needs it:
# the TV works out the phone-remote address and QR code by itself.
#
# Dependencies: none. server.py uses only Python's standard library (Python 3.8+,
# the container has 3.11), so there is no pip or apt step.
set -euo pipefail
cd "$(dirname "$0")"
PORT="${TVX_PORT:-8000}"
AUTOSTART=0
[ "${1:-}" = "--autostart" ] && AUTOSTART=1
# Only used for the summary printed at the end.
IP=$(ssh -G tvx | awk '/^hostname /{print $2}')
VERSION=$(date +%s)

# Sync files (deploy.sh itself stays on the Mac).
rsync -az --delete \
  --exclude '.DS_Store' --exclude '.git' --exclude 'deploy.sh' --exclude '.server.log' --exclude '__pycache__' --exclude '_metadata' \
  ./ tvx:~/tvx/

# Stamp the CSS/JS links with this deploy's version, so the TV and phone never
# run a cached old file next to a new one.
ssh -T tvx "sed -i 's/?v=[A-Za-z0-9]*\"/?v=$VERSION\"/g' ~/tvx/index.html ~/tvx/remote/index.html"

# (Re)start the server. If the tvx systemd user service is installed (see
# --autostart), restart that; otherwise run server.py in the background.
ssh -T tvx PORT="$PORT" AUTOSTART="$AUTOSTART" 'bash -s' <<'REMOTE'
set -e
command -v python3 >/dev/null || { echo "python3 is missing: sudo apt install -y python3"; exit 1; }
UNIT=~/.config/systemd/user/tvx.service
pkill -f "http.server $PORT" 2>/dev/null || true      # the original plain web server
pkill -f "python3 server.py" 2>/dev/null || true      # a background copy from an earlier deploy

# The service is (re)written on --autostart, and on every deploy once it exists,
# so an old one never keeps stale settings (earlier versions fixed the IP in it).
if [ "$AUTOSTART" = 1 ] || [ -f "$UNIT" ]; then
  mkdir -p ~/.config/systemd/user
  cat > "$UNIT" <<EOF_UNIT
[Unit]
Description=TVX dashboard + phone remote server
After=network-online.target

[Service]
WorkingDirectory=%h/tvx
ExecStart=/usr/bin/python3 %h/tvx/server.py --port $PORT --bind 0.0.0.0
Restart=always
RestartSec=2

[Install]
WantedBy=default.target
EOF_UNIT
  systemctl --user daemon-reload
  if [ "$AUTOSTART" = 1 ]; then systemctl --user enable tvx.service >/dev/null 2>&1; fi
fi

if [ -f "$UNIT" ] && systemctl --user is-enabled tvx.service >/dev/null 2>&1; then
  systemctl --user restart tvx.service
  how="systemd service (starts automatically)"
else
  for _ in $(seq 20); do ss -ltn | grep -q ":$PORT " || break; sleep 0.1; done
  cd ~/tvx
  setsid nohup python3 server.py --port "$PORT" --bind 0.0.0.0 >~/tvx/.server.log 2>&1 </dev/null &
  how="background process (run ./deploy.sh again after a restart, or use --autostart)"
fi

for _ in $(seq 40); do ss -ltn | grep -q ":$PORT " && break; sleep 0.1; done
if ss -ltn | grep -q ":$PORT "; then
  echo "server.py running on :$PORT as a $how"
else
  echo "server.py failed to start:"
  journalctl --user -u tvx -n 20 --no-pager 2>/dev/null || cat ~/tvx/.server.log
  exit 1
fi
REMOTE

cat <<EOF

Deployed.
  TV (ChromeOS Chrome):  http://localhost:$PORT
  Phone remote:          http://$IP:$PORT/remote   (the TV shows the current address and QR code)

Phone can't connect? Forward the ports once on the Chromebook:
  Settings -> About ChromeOS -> Developers -> Linux development environment
  -> Port forwarding -> Add: port $PORT, TCP, and port 8443, TCP (HTTPS for
  one-tap voice). Make sure both are switched on.
(Phone and Chromebook must be on the same Wi-Fi or hotspot.)

Updated the TVX Companion extension? Click its reload icon in chrome://extensions.
EOF
