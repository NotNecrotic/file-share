#!/usr/bin/env bash
# file-share installer / updater for Debian, Ubuntu, Fedora, RHEL, Arch (anything with systemd).
#
#   curl -fsSL https://raw.githubusercontent.com/NotNecrotic/file-share/master/install.sh | sudo bash
#
# Run it again any time to update to the latest version. Your env file and data are kept.
#
# Options (environment variables):
#   REPO_URL      git repo to install from
#   BRANCH        branch to install (default: master)
#   APP_DIR       where the code goes            (default: /opt/file-share)
#   DATA_PATH     database and core files        (default: /var/lib/file-share)
#   STORAGE_PATH  uploaded files                 (default: /var/lib/file-share/files)
#   PORT          port to listen on              (default: 3000)
#   HOST          address to listen on           (default: 127.0.0.1, i.e. only the local proxy can reach it)
#   NONINTERACTIVE=1  don't ask questions, use the values above
set -euo pipefail

REPO_URL="${REPO_URL:-https://github.com/NotNecrotic/file-share.git}"
BRANCH="${BRANCH:-master}"
APP_DIR="${APP_DIR:-/opt/file-share}"
SERVICE="file-share"
SERVICE_USER="file-share"
ENV_FILE="/etc/file-share/file-share.env"
NODE_MAJOR=22

info() { printf '\033[1m==>\033[0m %s\n' "$*"; }
die()  { printf 'Error: %s\n' "$*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || die "run as root (sudo)"
command -v systemctl >/dev/null || die "systemd is required"

# Ask a question on the terminal even when this script is piped from curl.
ask() { # ask <var> <question> <default>
  local var="$1" q="$2" def="$3" ans=""
  if [ "${NONINTERACTIVE:-0}" != "1" ] && [ -r /dev/tty ]; then
    read -r -p "$q [$def]: " ans < /dev/tty || true
  fi
  printf -v "$var" '%s' "${ans:-$def}"
}

# ---------------------------------------------------------------- packages
install_pkgs() {
  if command -v apt-get >/dev/null; then
    apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq "$@"
  elif command -v dnf >/dev/null; then dnf install -y -q "$@"
  elif command -v yum >/dev/null; then yum install -y -q "$@"
  elif command -v pacman >/dev/null; then pacman -Sy --noconfirm --needed "$@"
  else die "couldn't find a package manager; install: $*"; fi
}

need_node() {
  command -v node >/dev/null || return 0
  # Needs Node 22.13+ (built-in SQLite).
  node -e 'const [a,b]=process.versions.node.split(".").map(Number); process.exit(a>22||(a===22&&b>=13)?1:0)'
}

info "Installing system packages"
command -v git >/dev/null  || install_pkgs git
command -v curl >/dev/null || install_pkgs curl
# ffmpeg makes video thumbnails for Discord embeds. Optional: on RHEL/Fedora it needs RPM Fusion.
command -v ffmpeg >/dev/null || install_pkgs ffmpeg   || echo "Warning: couldn't install ffmpeg. Video embeds will work but show no thumbnail."

if need_node; then
  info "Installing Node.js ${NODE_MAJOR}"
  if command -v apt-get >/dev/null; then
    curl -fsSL "https://deb.nodesource.com/setup_${NODE_MAJOR}.x" | bash -
    install_pkgs nodejs
  elif command -v dnf >/dev/null || command -v yum >/dev/null; then
    curl -fsSL "https://rpm.nodesource.com/setup_${NODE_MAJOR}.x" | bash -
    install_pkgs nodejs
  elif command -v pacman >/dev/null; then
    install_pkgs nodejs npm
  fi
  need_node && die "Node.js 22.13 or newer is required (found $(node -v 2>/dev/null || echo none))"
fi
NODE_BIN="$(command -v node)"
info "Using Node $(node -v) at $NODE_BIN"

# ---------------------------------------------------------------- config
if [ -f "$ENV_FILE" ]; then
  info "Keeping existing config at $ENV_FILE"
  # Add settings introduced in newer versions.
  if ! grep -q '^DISCORD_CLIENT_ID=' "$ENV_FILE"; then
    printf '
# Sign in with Discord (optional). See README: "Sign in with Discord".
DISCORD_CLIENT_ID=
DISCORD_CLIENT_SECRET=
' >> "$ENV_FILE"
  fi
  # shellcheck disable=SC1090
  set -a; . "$ENV_FILE"; set +a
  DATA_PATH="${DATA_PATH:-/var/lib/file-share}"; STORAGE_PATH="${STORAGE_PATH:-$DATA_PATH/files}"
  HOST="${HOST:-127.0.0.1}"; PORT="${PORT:-3000}"
else
  ask DATA_PATH    "Data path (database and core files)" "${DATA_PATH:-/var/lib/file-share}"
  ask STORAGE_PATH "Storage path (uploaded files)"       "${STORAGE_PATH:-$DATA_PATH/files}"
  ask HOST         "Listen address (127.0.0.1 if the proxy runs on this machine, 0.0.0.0 if not)" "${HOST:-127.0.0.1}"
  ask PORT         "Port"                                "${PORT:-3000}"
  mkdir -p "$(dirname "$ENV_FILE")"
  cat > "$ENV_FILE" <<EOF
# file-share settings. Restart after changing: sudo systemctl restart $SERVICE
HOST=$HOST
PORT=$PORT
# Database and other core files
DATA_PATH=$DATA_PATH
# Where uploaded files are stored
STORAGE_PATH=$STORAGE_PATH
# Trust X-Forwarded-* headers from your reverse proxy
TRUST_PROXY=true

# Sign in with Discord (optional). Create an app at https://discord.com/developers/applications,
# add the redirect https://<your-domain>/api/auth/discord/callback under OAuth2, then fill these in.
DISCORD_CLIENT_ID=
DISCORD_CLIENT_SECRET=
EOF
  chmod 640 "$ENV_FILE"
  info "Wrote $ENV_FILE"
fi

# ---------------------------------------------------------------- user + dirs
if ! id "$SERVICE_USER" >/dev/null 2>&1; then
  info "Creating system user $SERVICE_USER"
  useradd --system --home-dir "$DATA_PATH" --no-create-home --shell /usr/sbin/nologin "$SERVICE_USER" 2>/dev/null \
    || useradd --system --home-dir "$DATA_PATH" --no-create-home --shell /sbin/nologin "$SERVICE_USER"
fi
mkdir -p "$DATA_PATH" "$STORAGE_PATH"
chown "$SERVICE_USER:$SERVICE_USER" "$DATA_PATH" "$STORAGE_PATH"
chmod 750 "$DATA_PATH" "$STORAGE_PATH"
chgrp "$SERVICE_USER" "$ENV_FILE"

# ---------------------------------------------------------------- code
if [ -d "$APP_DIR/.git" ]; then
  info "Updating $APP_DIR"
  git -C "$APP_DIR" fetch --depth 1 origin "$BRANCH"
  git -C "$APP_DIR" reset --hard "origin/$BRANCH"
else
  info "Cloning $REPO_URL"
  rm -rf "$APP_DIR"
  git clone --depth 1 --branch "$BRANCH" "$REPO_URL" "$APP_DIR"
fi

info "Building"
cd "$APP_DIR"
npm ci --no-audit --no-fund
npm run build
npm prune --omit=dev --no-audit --no-fund
chown -R root:root "$APP_DIR"

# ---------------------------------------------------------------- command line helper
cat > /usr/local/bin/file-share <<EOF
#!/usr/bin/env bash
# file-share helper:
#   file-share reset-password <username>   give a user a temporary password
#   file-share list-users
#   file-share update                      pull the latest version and rebuild
#   file-share logs | restart | status
set -e
case "\${1:-}" in
  update)
    tmp=\$(mktemp)
    cp $APP_DIR/install.sh "\$tmp"
    sudo NONINTERACTIVE=1 REPO_URL="\$(git -C $APP_DIR remote get-url origin)" BRANCH=$BRANCH APP_DIR=$APP_DIR bash "\$tmp"
    rm -f "\$tmp" ;;
  logs)    exec journalctl -u $SERVICE -f ;;
  restart) exec sudo systemctl restart $SERVICE ;;
  status)  exec systemctl status $SERVICE ;;
  *)       exec sudo -u $SERVICE_USER env DATA_PATH="$DATA_PATH" STORAGE_PATH="$STORAGE_PATH" \
             $NODE_BIN --disable-warning=ExperimentalWarning $APP_DIR/dist/server/cli.js "\$@" ;;
esac
EOF
chmod 755 /usr/local/bin/file-share

# ---------------------------------------------------------------- systemd
info "Installing systemd service"
cat > "/etc/systemd/system/$SERVICE.service" <<EOF
[Unit]
Description=file-share
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=$SERVICE_USER
Group=$SERVICE_USER
WorkingDirectory=$APP_DIR
EnvironmentFile=$ENV_FILE
Environment=NODE_ENV=production
ExecStart=$NODE_BIN --disable-warning=ExperimentalWarning $APP_DIR/dist/server/index.js
Restart=always
RestartSec=3

# Hardening
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=read-only
ReadWritePaths=$DATA_PATH $STORAGE_PATH

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable "$SERVICE" >/dev/null
systemctl restart "$SERVICE"
sleep 2
if systemctl is-active --quiet "$SERVICE"; then
  info "file-share is running on http://$HOST:$PORT"
  echo
  echo "  Next: point your reverse proxy at http://$HOST:$PORT, then open the site."
  echo "  The first visit shows a 'Create account' screen. That account becomes the admin."
  echo
  echo "  Config:  $ENV_FILE"
  echo "  Logs:    file-share logs"
  echo "  Update:  file-share update   (or re-run this installer)"
else
  journalctl -u "$SERVICE" -n 30 --no-pager || true
  die "the service failed to start (see the log above)"
fi
