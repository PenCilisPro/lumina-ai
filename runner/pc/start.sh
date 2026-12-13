#!/bin/sh
# Lumina runner, PC version: everything that runs in the "lumina" WSL
# distro. Windows starts this at sign-in (lumina-pc.ps1 puts a shortcut in
# the Startup folder) and it stays in the foreground: while it runs, WSL
# keeps the distro up. It restarts the runner if it stops, and every 30
# minutes it trims logs and caches so the disk never grows.
set -u
. /etc/lumina/runner.env
export SUPABASE_URL SUPABASE_ANON_KEY LUMINA_RUNNER_ALLOW LUMINA_RUNNER_ORIGINS RUNNER_PUBLIC_URL \
  RUNNER_SANDBOX RUNNER_MEMORY RUNNER_CPUS PORT HOST
LOG=/var/log/lumina
mkdir -p "$LOG" /run/tailscale /var/lib/tailscale
chmod 700 /run/tailscale /var/lib/tailscale   # only root talks to Tailscale

# one copy at a time
exec 9>/run/lumina-start.lock
flock -n 9 || { echo "Lumina runner is already running."; exit 0; }

say() { echo "[lumina $(date '+%H:%M:%S')] $*" >>"$LOG/start.log"; }

# public DNS next to WSL's, which can time out (WSL rewrites resolv.conf at start)
sh /opt/lumina/dns.sh
# full-size packets, so https through Tailscale Funnel doesn't stall
m=$(LUMINA_MTU="${LUMINA_MTU:-}" sh /opt/lumina/net.sh); [ -z "$m" ] || say "$m"

# --- limits for everything Lumina runs (best effort) ---------------------
CG=/sys/fs/cgroup
grep -q " $CG cgroup2 " /proc/mounts || mount -t cgroup2 none "$CG" 2>/dev/null
if [ -f "$CG/cgroup.controllers" ]; then
  echo "+memory +pids +cpu" >"$CG/cgroup.subtree_control" 2>/dev/null
  mkdir -p "$CG/lumina"
  echo "${RUNNER_MEMORY_BYTES:-2147483648}" >"$CG/lumina/memory.max" 2>/dev/null
  echo 0 >"$CG/lumina/memory.swap.max" 2>/dev/null
  echo 512 >"$CG/lumina/pids.max" 2>/dev/null
  echo "$(( ${RUNNER_CPUS:-1} * 100000 )) 100000" >"$CG/lumina/cpu.max" 2>/dev/null
else
  say "no cgroup v2 here: commands run without a memory cap (WSL's own limit still applies)"
fi

# --- /tmp lives in memory, so temp files never touch the disk -----------
if ! grep -q " /tmp tmpfs " /proc/mounts; then
  mount -t tmpfs -o size=512m,mode=1777,nosuid,nodev tmpfs /tmp
fi
mkdir -p /tmp/.X11-unix /tmp/.lumina-jobs
chmod 1777 /tmp/.X11-unix
chown lumina:lumina /tmp/.lumina-jobs

# --- the workspace: a fixed-size disk image, so it can never grow --------
IMG=/var/lib/lumina/workspace.img
if ! grep -q " /workspace " /proc/mounts; then
  e2fsck -p "$IMG" >>"$LOG/start.log" 2>&1
  mkdir -p /workspace
  mount -o loop,nodev,nosuid "$IMG" /workspace || { say "couldn't mount the workspace"; exit 1; }
fi
chown lumina:lumina /workspace

# --- the fixed https address (Tailscale Funnel) ---------------------------
if ! pgrep -x tailscaled >/dev/null; then
  tailscaled --tun=userspace-networking --state=/var/lib/tailscale/tailscaled.state \
    --socket=/run/tailscale/tailscaled.sock >>"$LOG/tailscaled.log" 2>&1 &
fi

# --- housekeeping: logs and caches stay small ------------------------------
trim() {   # keep the last 200 KB of a log, in place (writers append)
  f=$1
  [ -f "$f" ] || return 0
  [ "$(wc -c <"$f")" -gt 1048576 ] || return 0
  tail -c 204800 "$f" >"$f.tmp" && cat "$f.tmp" >"$f" && rm -f "$f.tmp"
}
housekeeping() {
  while :; do
    for f in "$LOG"/*.log /tmp/.lumina-desktop/*.log; do trim "$f"; done
    rm -rf /var/cache/apk/* /root/.npm/_cacache 2>/dev/null
    used=$(df -m / | awk 'NR==2 {print $3}')
    [ "${used:-0}" -gt 3300 ] && say "warning: the system disk uses ${used} MB (expected under 1500)"
    sleep 1800
  done
}
housekeeping &

# --- the runner; started again if it stops --------------------------------
say "starting"
while :; do
  node /opt/lumina-runner/server.js >>"$LOG/runner.log" 2>&1
  say "runner stopped (exit $?), starting again in 3 s"
  sleep 3
done
