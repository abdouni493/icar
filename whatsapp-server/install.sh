#!/bin/bash
# Installation du serveur WhatsApp I-CAR sur Debian (VM e2-micro). Relançable sans risque.
set -e
if [ ! -f /swapfile ]; then fallocate -l 1G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile && echo '/swapfile none swap sw 0 0' >> /etc/fstab; fi
if ! command -v node >/dev/null || [ "$(node -v | cut -d. -f1 | tr -d v)" -lt 20 ]; then
  curl -fsSL https://deb.nodesource.com/setup_20.x | bash - && apt-get install -y nodejs
fi
mkdir -p /opt/icar-wa /var/lib/icar-wa
for f in package.json server.js; do curl -fsSL "https://raw.githubusercontent.com/abdouni493/icar/main/whatsapp-server/$f" -o /opt/icar-wa/$f; done
cd /opt/icar-wa && npm install --omit=dev --no-audit --no-fund
[ -f /etc/icar-wa.env ] || echo "API_KEY=$(head -c 24 /dev/urandom | base64 | tr -dc A-Za-z0-9)" > /etc/icar-wa.env
chmod 600 /etc/icar-wa.env
cat > /etc/systemd/system/icar-wa.service <<'UNIT'
[Unit]
Description=I-CAR WhatsApp server
After=network-online.target
[Service]
EnvironmentFile=/etc/icar-wa.env
Environment=AUTH_DIR=/var/lib/icar-wa/auth
Environment=PORT=8080
WorkingDirectory=/opt/icar-wa
ExecStart=/usr/bin/node server.js
Restart=always
RestartSec=5
[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload && systemctl enable icar-wa && systemctl restart icar-wa
