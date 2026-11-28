#!/usr/bin/env bash
# Instala (ou atualiza) o painel numa VPS Ubuntu/Debian.
# Uso: sudo bash instalar-vps.sh [dominio]
#   com dominio  -> HTTPS automatico (https://dominio)
#   sem dominio  -> acesso por http://IP-DA-VPS
# Rodar de novo atualiza o codigo e mantem os dados (pasta data/).
set -euo pipefail

DOMAIN="${1:-}"
SRC_DIR="$(cd "$(dirname "$0")/.." && pwd)"

if [ "$(id -u)" -ne 0 ]; then echo "Rode como root: sudo bash $0 $DOMAIN"; exit 1; fi

echo ">> Instalando dependencias..."
apt-get update -y
apt-get install -y curl ca-certificates gnupg debian-keyring debian-archive-keyring apt-transport-https

if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 22 ]; then
  echo ">> Instalando Node.js 22..."
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi

# Nome e id do painel vem do marca.json
APP_ID="$(node -p "try{const m=require('$SRC_DIR/marca.json');String(m.id||m.nome||'painel').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g,'').replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+\$/g,'')||'painel'}catch(e){'painel'}")"
APP_NAME="$(node -p "try{require('$SRC_DIR/marca.json').nome||'Painel'}catch(e){'Painel'}")"
APP_PORT="$(node -p "try{Number(require('$SRC_DIR/marca.json').porta)||3000}catch(e){3000}")"
APP_DIR="/opt/$APP_ID"

if ! command -v caddy >/dev/null; then
  echo ">> Instalando Caddy (proxy com HTTPS automatico)..."
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -y
  apt-get install -y caddy
fi

echo ">> Copiando o $APP_NAME para $APP_DIR..."
id -u "$APP_ID" >/dev/null 2>&1 || useradd --system --home "$APP_DIR" --shell /usr/sbin/nologin "$APP_ID"
mkdir -p "$APP_DIR/data"
if [ "$SRC_DIR" != "$APP_DIR" ]; then
  rm -rf "$APP_DIR/lib" "$APP_DIR/public" "$APP_DIR/scripts"
  cp -r "$SRC_DIR/server.js" "$SRC_DIR/package.json" "$SRC_DIR/marca.json" "$SRC_DIR/lib" "$SRC_DIR/public" "$SRC_DIR/scripts" "$APP_DIR/"
fi
chown -R "$APP_ID:$APP_ID" "$APP_DIR"

echo ">> Criando servico $APP_ID..."
cat > "/etc/systemd/system/$APP_ID.service" <<EOF
[Unit]
Description=$APP_NAME
After=network.target

[Service]
User=$APP_ID
WorkingDirectory=$APP_DIR
Environment=PORT=$APP_PORT
Environment=DATA_DIR=$APP_DIR/data
ExecStart=/usr/bin/node --no-warnings server.js
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable "$APP_ID"
systemctl restart "$APP_ID"

echo ">> Configurando o Caddy..."
if [ -n "$DOMAIN" ]; then SITE="$DOMAIN"; else SITE=":80"; fi
cat > /etc/caddy/Caddyfile <<EOF
$SITE {
  encode gzip
  reverse_proxy 127.0.0.1:$APP_PORT
}
EOF
systemctl restart caddy

if command -v ufw >/dev/null && ufw status | grep -q active; then
  ufw allow 80/tcp; ufw allow 443/tcp
fi

IP="$(curl -fsS https://api.ipify.org || hostname -I | awk '{print $1}')"
echo
echo "============================================================"
if [ -n "$DOMAIN" ]; then
  echo " $APP_NAME no ar: https://$DOMAIN"
  echo " (o dominio precisa apontar para o IP $IP no DNS)"
else
  echo " $APP_NAME no ar: http://$IP"
fi
echo " Depois de criar sua conta, coloque esse endereco em"
echo " Configuracoes -> URL publica."
echo " Ver logs: journalctl -u $APP_ID -f"
echo "============================================================"
