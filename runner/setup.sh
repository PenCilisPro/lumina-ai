#!/usr/bin/env bash
# Lumina runner: one-shot setup for a fresh Ubuntu 22.04 / 24.04 VM
# (made for Oracle Cloud's Always Free Ampere A1, works on any Ubuntu VM).
#
#   git clone https://github.com/PenCilisPro/lumina-ai
#   sudo bash lumina-ai/runner/setup.sh --allow you@example.com
#
# Options:
#   --allow LIST     Lumina accounts that may use the VM: emails or Supabase
#                    user ids, comma-separated. Required.
#   --domain NAME    The address Lumina uses. Default: <public-ip>.sslip.io,
#                    a free name that points at this VM, no DNS to set up.
#   --origin URL     The Lumina website allowed to call the runner.
#                    Default: https://lumina-ai-sooty-nine.vercel.app
#   --disk SIZE      Disk for each workspace (default 10G).
#   --no-internet    Sandboxes get no internet (no git clone, npm install…).
#
# It installs Docker (on an XFS disk image so each workspace gets a real
# disk cap), Node 22, Caddy (HTTPS from Let's Encrypt) and the runner as
# a systemd service. Running it again updates the runner and keeps
# everyone's files.
set -euo pipefail

ALLOW=""
DOMAIN=""
ORIGIN="https://lumina-ai-sooty-nine.vercel.app"
DISK="10G"
NETWORK="bridge"

while [ $# -gt 0 ]; do
  case "$1" in
    --allow) ALLOW="${2:-}"; shift 2 ;;
    --domain) DOMAIN="${2:-}"; shift 2 ;;
    --origin) ORIGIN="${2:-}"; shift 2 ;;
    --disk) DISK="${2:-}"; shift 2 ;;
    --no-internet) NETWORK="none"; shift ;;
    -h|--help) sed -n '2,22p' "$0"; exit 0 ;;
    *) echo "Unknown option: $1 (see --help)"; exit 1 ;;
  esac
done

say() { printf '\n\033[1;35m==>\033[0m %s\n' "$*"; }
die() { printf '\n\033[1;31mStopped:\033[0m %s\n' "$*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || die "Run it with sudo: sudo bash $0 --allow you@example.com"
[ -n "$ALLOW" ] || die "Say who may use the VM: --allow you@example.com (your Lumina sign-in email)."
. /etc/os-release
[ "${ID:-}" = "ubuntu" ] || die "This script is for Ubuntu. This VM runs ${PRETTY_NAME:-something else}."
[[ "$DISK" =~ ^[0-9]+[GgMm]$ ]] || die "--disk must look like 10G."
[[ "$ORIGIN" =~ ^https?://[A-Za-z0-9.:-]+$ ]] || die "--origin must be a site address like https://example.com"

SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
[ -f "$SRC/runner/server.js" ] || die "Run this from the lumina-ai folder you cloned (runner/server.js not found)."

ARCH="$(dpkg --print-architecture)"   # arm64 on Ampere A1, amd64 elsewhere
case "$ARCH" in arm64) NODE_ARCH=arm64 ;; amd64) NODE_ARCH=x64 ;; *) die "Unsupported CPU: $ARCH" ;; esac

export DEBIAN_FRONTEND=noninteractive

say "Installing basics"
apt-get update -y
apt-get install -y ca-certificates curl gnupg git xfsprogs iptables

# ---------------------------------------------------------------- Docker disk
# Docker on XFS with project quotas lets every workspace have a hard disk cap
# (docker run --storage-opt size=10G). Ubuntu's disk is ext4, so Docker gets
# its own XFS disk image, made once.
IMG=/var/lib/lumina-docker.img
if ! mountpoint -q /var/lib/docker; then
  if [ -d /var/lib/docker ] && [ -n "$(ls -A /var/lib/docker 2>/dev/null)" ]; then
    echo "Docker already keeps data in /var/lib/docker; leaving it alone. Workspaces get no disk cap."
    DISK=""
  else
    say "Making Docker's disk"
    FREE_G=$(( $(df --output=avail -B1G / | tail -1) ))
    SIZE_G=$(( FREE_G - 8 ))
    [ "$SIZE_G" -gt 60 ] && SIZE_G=60
    [ "$SIZE_G" -ge 15 ] || die "Only ${FREE_G} GB free. Give the VM a bigger boot volume (Always Free includes 200 GB in total)."
    [ -f "$IMG" ] || fallocate -l "${SIZE_G}G" "$IMG"
    if ! blkid "$IMG" >/dev/null 2>&1; then mkfs.xfs -q -n ftype=1 "$IMG"; fi
    mkdir -p /var/lib/docker
    grep -q "^$IMG " /etc/fstab || echo "$IMG /var/lib/docker xfs loop,pquota,nofail 0 0" >> /etc/fstab
    mount /var/lib/docker
    echo "Docker disk: ${SIZE_G} GB"
  fi
fi

# ---------------------------------------------------------------- Docker
if ! command -v docker >/dev/null; then
  say "Installing Docker"
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  echo "deb [arch=$ARCH signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu ${VERSION_CODENAME} stable" > /etc/apt/sources.list.d/docker.list
  apt-get update -y
  mkdir -p /etc/docker
  # overlay2 (not the containerd image store) is what supports per-container
  # disk caps; no container may gain privileges; logs can't fill the disk.
  # Public DNS, because Oracle's resolver sits at 169.254.169.254, which the
  # firewall below closes to sandboxes.
  cat > /etc/docker/daemon.json <<'JSON'
{
  "storage-driver": "overlay2",
  "features": { "containerd-snapshotter": false },
  "log-driver": "local",
  "log-opts": { "max-size": "10m", "max-file": "2" },
  "icc": false,
  "dns": ["1.1.1.1", "8.8.8.8"],
  "no-new-privileges": true,
  "live-restore": true
}
JSON
  apt-get install -y docker-ce docker-ce-cli containerd.io
fi
systemctl enable --now docker

# ---------------------------------------------------------------- Node
if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 20 ]; then
  say "Installing Node 22"
  TMP="$(mktemp -d)"
  curl -fsSL "https://nodejs.org/dist/latest-v22.x/SHASUMS256.txt" -o "$TMP/SHASUMS256.txt"
  FILE="$(grep -oE "node-v22\.[0-9]+\.[0-9]+-linux-${NODE_ARCH}\.tar\.xz" "$TMP/SHASUMS256.txt" | head -1)"
  [ -n "$FILE" ] || die "Couldn't find Node 22 for $NODE_ARCH."
  curl -fsSL "https://nodejs.org/dist/latest-v22.x/$FILE" -o "$TMP/$FILE"
  (cd "$TMP" && grep " $FILE\$" SHASUMS256.txt | sha256sum -c -)
  rm -rf /opt/node && mkdir -p /opt/node
  tar -xJf "$TMP/$FILE" -C /opt/node --strip-components=1
  ln -sf /opt/node/bin/node /usr/local/bin/node
  rm -rf "$TMP"
fi

# ---------------------------------------------------------------- Sandbox image
say "Building the sandbox (the computer each workspace gets, with its screen and browser; a few minutes)"
docker build -q -t lumina-runner-sandbox:1 "$SRC/runner/sandbox"

if [ -n "$DISK" ]; then
  if ! docker run --rm --storage-opt size=1G lumina-runner-sandbox:1 true >/dev/null 2>&1; then
    echo "This Docker can't cap disk per workspace; continuing without a disk cap."
    DISK=""
  fi
fi

# ---------------------------------------------------------------- Firewall
# Sandboxes may reach the internet, but not the cloud's metadata service
# (it hands out the VM's credentials) or private networks. Ports 80 and
# 443 open for Caddy; Oracle's Ubuntu image rejects everything but SSH.
say "Setting up the firewall"
cat > /usr/local/sbin/lumina-firewall <<'SH'
#!/bin/sh
add() { iptables -C "$@" 2>/dev/null || iptables -I "$@"; }
iptables -N DOCKER-USER 2>/dev/null || true
for net in 169.254.0.0/16 10.0.0.0/8 172.16.0.0/12 192.168.0.0/16 100.64.0.0/10; do
  add DOCKER-USER -i docker0 -d "$net" -j DROP
done
add DOCKER-USER -i docker0 -m conntrack --ctstate RELATED,ESTABLISHED -j RETURN
add INPUT -p tcp --dport 443 -j ACCEPT
add INPUT -p tcp --dport 80 -j ACCEPT
SH
chmod 0755 /usr/local/sbin/lumina-firewall
cat > /etc/systemd/system/lumina-firewall.service <<'UNIT'
[Unit]
Description=Lumina runner firewall rules
After=docker.service netfilter-persistent.service
Requires=docker.service

[Service]
Type=oneshot
ExecStart=/usr/local/sbin/lumina-firewall
RemainAfterExit=yes

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable lumina-firewall
systemctl restart lumina-firewall

# ---------------------------------------------------------------- Runner
say "Installing the runner"
id lumina-runner >/dev/null 2>&1 || useradd --system --home /opt/lumina-runner --shell /usr/sbin/nologin lumina-runner
usermod -aG docker lumina-runner
mkdir -p /opt/lumina-runner/js
rm -rf /opt/lumina-runner/runner
cp -r "$SRC/runner" /opt/lumina-runner/runner
cp "$SRC/js/supabase-config.js" /opt/lumina-runner/js/supabase-config.js
# noVNC shows the VM's screen in the apps; the lockfile pins and checks it
NPM="$(command -v npm || echo /opt/node/bin/npm)"
[ -x "$NPM" ] || die "npm is missing (it comes with Node)."
(cd /opt/lumina-runner/runner && "$NPM" ci --omit=dev --ignore-scripts --no-audit --no-fund --loglevel=error)
chown -R root:root /opt/lumina-runner

MEM_MB=$(( $(awk '/MemTotal/ {print $2}' /proc/meminfo) / 1024 ))
CPUS=$(nproc)
SB_CPUS=$(( CPUS > 1 ? CPUS - 1 : 1 ))
SB_MEM=$(( MEM_MB * 6 / 10 ))

ENVF=/etc/lumina-runner.env
cat > "$ENVF" <<ENV
# Lumina runner settings. Edit, then: sudo systemctl restart lumina-runner
LUMINA_RUNNER_ALLOW=$ALLOW
LUMINA_RUNNER_ORIGINS=$ORIGIN
RUNNER_CPUS=$SB_CPUS
RUNNER_MEMORY=${SB_MEM}m
RUNNER_DISK=$DISK
RUNNER_NETWORK=$NETWORK
RUNNER_MAX_USERS=3
RUNNER_MAX_TIMEOUT=300
RUNNER_RATE=120
RUNNER_CONCURRENCY=3
ENV
chmod 0640 "$ENVF"

cat > /etc/systemd/system/lumina-runner.service <<'UNIT'
[Unit]
Description=Lumina runner (Lumina Code's computer on this VM)
After=docker.service network-online.target
Requires=docker.service
Wants=network-online.target

[Service]
User=lumina-runner
Group=lumina-runner
SupplementaryGroups=docker
EnvironmentFile=/etc/lumina-runner.env
Environment=HOST=127.0.0.1 PORT=8787 DOCKER_CONFIG=/tmp/docker
ExecStart=/usr/local/bin/node /opt/lumina-runner/runner/server.js
Restart=always
RestartSec=3
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable lumina-runner
systemctl restart lumina-runner

# ---------------------------------------------------------------- HTTPS
if [ -z "$DOMAIN" ]; then
  IP="$(curl -fsS --max-time 10 https://api.ipify.org || true)"
  [[ "$IP" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]] || die "Couldn't find this VM's public IP. Pass --domain."
  DOMAIN="${IP//./-}.sslip.io"
fi

if ! command -v caddy >/dev/null; then
  say "Installing Caddy (HTTPS)"
  curl -fsSL https://dl.cloudsmith.io/public/caddy/stable/gpg.key | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -fsSL https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt -o /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -y
  apt-get install -y caddy
fi
cat > /etc/caddy/Caddyfile <<CADDY
$DOMAIN {
	encode gzip
	header {
		Strict-Transport-Security "max-age=31536000"
		-Server
	}
	reverse_proxy 127.0.0.1:8787 {
		transport http {
			read_timeout 10m
		}
	}
}
CADDY
systemctl enable caddy
systemctl reload caddy 2>/dev/null || systemctl restart caddy

# ---------------------------------------------------------------- Check
say "Checking"
sleep 2
curl -fsS http://127.0.0.1:8787/health && echo
for i in 1 2 3 4 5 6 7 8 9 10 11 12; do
  if curl -fsS --max-time 5 "https://$DOMAIN/health" >/dev/null 2>&1; then OK=1; break; fi
  sleep 5
done

echo
if [ "${OK:-}" = 1 ]; then
  printf '\033[1;32mDone.\033[0m Your runner: https://%s\n' "$DOMAIN"
else
  printf '\033[1;33mAlmost.\033[0m The runner is up, but https://%s isn'"'"'t reachable yet.\n' "$DOMAIN"
  echo "Usually: ports 80 and 443 aren't open in Oracle's Security List (see runner/SETUP.md, step 3)."
  echo "Then: sudo systemctl restart caddy"
fi
cat <<EOF

Next:
  1. Vercel → lumina-ai → Settings → Environment Variables:
       LUMINA_RUNNER_URL = https://$DOMAIN
     then redeploy. The web Code tab now runs on this VM.
  2. iPhone apps: put https://$DOMAIN in LuminaConfig.runnerURL (ios/ and ios-bot/), then build.

Allowed: $ALLOW   (change in $ENVF, then: sudo systemctl restart lumina-runner)
Logs:    journalctl -u lumina-runner -f
EOF
