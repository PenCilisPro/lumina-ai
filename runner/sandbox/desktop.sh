#!/bin/sh
# The VM's screen, inside the user's container (runs as the "node" user).
# Starts what isn't running yet, so it is safe to run again and again:
#   display :1 (Xvfb), a window manager, Chromium, and two VNC servers on
#   the container's own localhost: 5900 shows the screen without letting
#   anyone type (Watch), 5901 also takes mouse and keyboard (Take control).
# The runner reaches them only through `docker exec ... socat`, so nothing
# here listens outside the container.
set -u
export DISPLAY=:1
D=/tmp/.lumina-desktop
mkdir -p "$D"
W=${LUMINA_SCREEN_W:-1280}
H=${LUMINA_SCREEN_H:-800}

up() { xdpyinfo >/dev/null 2>&1; }

if ! up; then
  rm -f /tmp/.X1-lock /tmp/.X11-unix/X1
  Xvfb :1 -screen 0 "${W}x${H}x24" -nolisten tcp -dpi 96 >"$D/xvfb.log" 2>&1 &
  i=0
  while ! up; do
    i=$((i + 1))
    if [ "$i" -gt 100 ]; then echo "The VM's screen didn't start."; exit 1; fi
    sleep 0.1
  done
fi

if ! pgrep -x fluxbox >/dev/null; then
  mkdir -p "$HOME/.fluxbox"
  [ -f "$HOME/.fluxbox/init" ] || printf 'session.screen0.toolbar.visible: true\nsession.screen0.toolbar.placement: BottomCenter\nsession.screen0.workspaces: 1\nsession.screen0.rootCommand: fbsetroot -solid "#15151c"\n' >"$HOME/.fluxbox/init"
  fluxbox >"$D/wm.log" 2>&1 &
fi

vnc() {
  # $1 port, then extra flags
  port=$1; shift
  if [ "${LUMINA_VNC_UNIX:-}" = "1" ]; then
    # PC version: a Unix socket only the runner can open, no TCP port,
    # because a PC's other WSL distros and Windows share localhost.
    # -unixsock with -rfbport 0 serves VNC on the socket and opens no TCP
    # port (-unixsockonly is not in every x11vnc and still opened TCP).
    chmod 700 "$D"
    pgrep -f "x11vnc .*-unixsock $D/vnc-$port.sock" >/dev/null && return 0
    rm -f "$D/vnc-$port.sock"
    x11vnc -display :1 -unixsock "$D/vnc-$port.sock" -rfbport 0 -noipv6 -localhost -shared -forever -nopw -quiet \
      -xkb -noxdamage -cursor arrow -bg -o "$D/vnc-$port.log" "$@" >/dev/null 2>&1
    return 0
  fi
  pgrep -f "x11vnc .*-rfbport $port( |$)" >/dev/null && return 0
  x11vnc -display :1 -localhost -rfbport "$port" -shared -forever -nopw -quiet \
    -xkb -noxdamage -cursor arrow -bg -o "$D/vnc-$port.log" "$@" >/dev/null 2>&1
}
vnc 5900 -viewonly
vnc 5901

# Debian (the VM's container) calls it chromium; Alpine (the PC version)
# may call it chromium-browser. Both run /usr/lib/chromium/chromium.
CHROMIUM=chromium
command -v chromium >/dev/null 2>&1 || CHROMIUM=chromium-browser
if ! pgrep -f "/usr/lib/chromium/chromium" >/dev/null; then
  # The container is the sandbox (no capabilities, its own user), so
  # Chromium's own sandbox, which needs privileges, is off.
  # the disk cache is capped so browsing can't fill the workspace
  "$CHROMIUM" --no-sandbox --disable-dev-shm-usage --disable-gpu --no-first-run \
    --disk-cache-size=52428800 --media-cache-size=10485760 \
    --no-default-browser-check --password-store=basic --start-maximized \
    --window-position=0,0 --window-size="$W,$H" \
    --user-data-dir="$HOME/.lumina-browser" "${LUMINA_START_URL:-https://www.google.com}" \
    >"$D/chromium.log" 2>&1 &
  sleep 1
fi

echo "ok ${W}x${H}"
