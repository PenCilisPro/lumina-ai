#!/bin/sh
# Lumina runner, PC version: sets up the "lumina" WSL distro (Alpine).
# lumina-pc.ps1 runs this inside the distro; you don't run it yourself.
#
#   sh setup-wsl.sh --allow you@example.com [--workspace-mb 2048]
#   sh setup-wsl.sh --update        (new runner code, keeps files and sign-ins)
#
# Disk use is capped on purpose (the whole PC version stays under 5 GB):
#   system (Alpine, Node, Chromium, fonts, Tailscale)   about 1 GB
#   your workspace: a fixed-size disk image             2 GB by default
#   /tmp: in memory, not on disk                         0
#   logs: trimmed to 1 MB each by start.sh               a few MB
set -eu

ALLOW=""
ORIGIN="https://lumina-ai-sooty-nine.vercel.app"
WS_MB=2048
UPDATE=0
TUNNEL=1
PORT=18787

while [ $# -gt 0 ]; do
  case "$1" in
    --allow) ALLOW="${2:-}"; shift 2 ;;
    --origin) ORIGIN="${2:-}"; shift 2 ;;
    --workspace-mb) WS_MB="${2:-}"; shift 2 ;;
    --update) UPDATE=1; shift ;;
    --no-tunnel) TUNNEL=0; shift ;;   # tests: skip Tailscale
    -h|--help) sed -n '2,16p' "$0"; exit 0 ;;
    *) echo "Unknown option: $1"; exit 1 ;;
  esac
done

SRC=$(cd "$(dirname "$0")/../.." && pwd)
step() { printf '\n== %s\n' "$*"; }
die() { printf '\nSetup stopped: %s\n' "$*" >&2; exit 1; }

[ "$(id -u)" = 0 ] || die "run as root (lumina-pc.ps1 does)"
[ -f /etc/alpine-release ] || die "this is for the lumina WSL distro (Alpine)"
case "$WS_MB" in ''|*[!0-9]*) die "--workspace-mb must be a number" ;; esac
[ "$WS_MB" -ge 256 ] && [ "$WS_MB" -le 2560 ] || die "--workspace-mb must be 256 to 2560, to stay under 5 GB"
if [ "$UPDATE" = 0 ] && [ -z "$ALLOW" ] && [ ! -f /etc/lumina/runner.env ]; then
  die "--allow is required: your Lumina sign-in email"
fi

step "Installing packages"
grep -q '/community' /etc/apk/repositories || sed -n 's#/main$#/community#p' /etc/apk/repositories >>/etc/apk/repositories
apk update -q
apk add --no-cache \
  nodejs npm git bash coreutils util-linux-misc procps-ng findutils ripgrep less unzip curl ca-certificates \
  python3 py3-pip su-exec socat e2fsprogs \
  xvfb x11vnc xdpyinfo xdotool scrot fluxbox chromium \
  tailscale
# nice to have; setup goes on without them
for p in xterm font-noto font-noto-thai font-noto-emoji font-noto-cjk; do
  apk add --no-cache "$p" >/dev/null 2>&1 || echo "  (skipped $p)"
done

step "The sandbox user"
id lumina >/dev/null 2>&1 || adduser -D -u 1000 -h /workspace -s /bin/bash lumina
# It may write only in /workspace (a fixed 2 GB image) and /tmp (512 MB of
# RAM), so nothing it does can grow the distro's disk, even where WSL can't
# cap that disk.
rm -rf /var/tmp && ln -s /tmp /var/tmp
find / -xdev -type d -perm -0002 ! -path /tmp -exec chmod o-w {} + 2>/dev/null || true
mkdir -p /opt/lumina /opt/lumina-runner /etc/lumina /var/lib/lumina /var/log/lumina /workspace
chmod 700 /etc/lumina /var/lib/lumina

step "The runner"
cp "$SRC/runner/sandbox/tool.js" "$SRC/runner/sandbox/computer.js" "$SRC/runner/sandbox/desktop.sh" /opt/lumina/
cp "$SRC/runner/pc/run-as.sh" "$SRC/runner/pc/start.sh" "$SRC/runner/pc/dns.sh" "$SRC/runner/pc/net.sh" /opt/lumina/
chmod 755 /opt/lumina/*
rm -rf /opt/lumina-runner/lib /opt/lumina-runner/public
cp -r "$SRC/runner/server.js" "$SRC/runner/lib" "$SRC/runner/public" "$SRC/runner/package.json" "$SRC/runner/package-lock.json" /opt/lumina-runner/
(cd /opt/lumina-runner && npm ci --omit=dev --no-audit --no-fund --loglevel=error)
npm cache clean --force >/dev/null 2>&1 || true

step "Settings"
sbval() { node -e 'const s=require("fs").readFileSync(process.argv[1],"utf8");const m=s.match(new RegExp("\\b"+process.argv[2]+":\\s*\"([^\"]*)\""));process.stdout.write(m?m[1]:"")' "$SRC/js/supabase-config.js" "$1"; }
SB_URL=$(sbval url)
SB_ANON=$(sbval anonKey)
[ -n "$SB_URL" ] && [ -n "$SB_ANON" ] || die "couldn't read js/supabase-config.js"
OLD_URL=""
if [ -f /etc/lumina/runner.env ]; then
  . /etc/lumina/runner.env
  [ -n "$ALLOW" ] || ALLOW="$LUMINA_RUNNER_ALLOW"
  OLD_URL="${RUNNER_PUBLIC_URL:-}"
fi
case "$ALLOW" in *,*|*" "*) die "the PC version has one owner: give one email" ;; esac
write_env() {
  cat >/etc/lumina/runner.env <<ENV
SUPABASE_URL='$SB_URL'
SUPABASE_ANON_KEY='$SB_ANON'
LUMINA_RUNNER_ALLOW='$ALLOW'
LUMINA_RUNNER_ORIGINS='$ORIGIN'
RUNNER_PUBLIC_URL='$1'
LUMINA_MTU='${LUMINA_MTU:-}'
RUNNER_SANDBOX=local
RUNNER_CPUS=1
RUNNER_MEMORY=2g
RUNNER_MEMORY_BYTES=2147483648
HOST=127.0.0.1
PORT=$PORT
ENV
  chmod 600 /etc/lumina/runner.env
}
write_env "$OLD_URL"

step "Your workspace (${WS_MB} MB, fixed)"
IMG=/var/lib/lumina/workspace.img
if [ ! -f "$IMG" ]; then
  truncate -s "${WS_MB}M" "$IMG"
  mkfs.ext4 -q -F -m 0 -L lumina-ws "$IMG"
fi

step "Keeping Windows' files out of reach"
cat >/etc/wsl.conf <<'CONF'
# Lumina runner: this distro is a sandbox. It doesn't mount Windows' drives
# and can't start Windows programs.
[automount]
enabled = false
mountFsTab = false
[interop]
enabled = false
appendWindowsPath = false
[user]
default = root
CONF

if [ "$TUNNEL" = 1 ] && [ "$UPDATE" = 0 ] && [ -z "$OLD_URL" ]; then
  step "Your fixed https address (Tailscale)"
  mkdir -p /run/tailscale /var/lib/tailscale && chmod 700 /run/tailscale /var/lib/tailscale
  if ! pgrep -x tailscaled >/dev/null; then
    tailscaled --tun=userspace-networking --state=/var/lib/tailscale/tailscaled.state \
      --socket=/run/tailscale/tailscaled.sock >/var/log/lumina/tailscaled.log 2>&1 &
    sleep 2
  fi
  echo "Sign in to Tailscale (free) with the link below. Use any account you like."
  tailscale up --hostname=lumina
  echo
  echo "Turning on Funnel, so Lumina on your phone can reach this PC."
  echo "If a link shows, open it and press Enable, then come back."
  tailscale funnel --bg "$PORT"
  NAME=$(tailscale status --json | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s);process.stdout.write(String((j.Self&&j.Self.DNSName)||"").replace(/\.$/,""))})')
  [ -n "$NAME" ] || die "couldn't read the Tailscale address"
  write_env "https://$NAME"
  echo "https://$NAME" >/var/lib/lumina/url
fi

step "Cleaning up"
rm -rf /var/cache/apk/* /root/.npm /root/.cache 2>/dev/null || true

step "Done"
echo "System disk in use: $(df -m / | awk 'NR==2 {print $3}') MB"
echo "Workspace: ${WS_MB} MB fixed"
if [ -f /var/lib/lumina/url ]; then echo "Your runner's address: $(cat /var/lib/lumina/url)"; fi
exit 0
