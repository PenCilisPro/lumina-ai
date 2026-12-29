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

# Fluxbox's settings are ours, so they are written every time: an older
# install left a taskbar ("Workspace 1") along the bottom that covered part
# of Chromium. Now there is no taskbar, and Chromium always fills the whole
# screen with no frame, so nothing is cut off at the top or hidden below.
mkdir -p "$HOME/.fluxbox"
cat >"$HOME/.fluxbox/init" <<'FB'
session.screen0.toolbar.visible: false
session.screen0.slit.autoHide: true
session.screen0.workspaces: 1
session.screen0.workspacewarping: false
session.screen0.fullMaximization: true
session.screen0.defaultDeco: NONE
session.screen0.rootCommand: fbsetroot -solid "#15151c"
session.screen0.tabs.usePixmap: false
session.appsFile: ~/.fluxbox/apps
FB
cat >"$HOME/.fluxbox/apps" <<'FB'
[app] (class=[Cc]hromium.*)
  [Deco]       {NONE}
  [Position]   (UPPERLEFT) {0 0}
  [Dimensions] {100% 100%}
  [Maximized]  {yes}
[end]
FB
if ! pgrep -x fluxbox >/dev/null; then
  fluxbox >"$D/wm.log" 2>&1 &
  sleep 0.3
fi

vnc() {
  # $1 port, then extra flags
  port=$1; shift
  pgrep -f "x11vnc .*-rfbport $port( |$)" >/dev/null && return 0
  x11vnc -display :1 -localhost -rfbport "$port" -shared -forever -nopw -quiet \
    -xkb -noxdamage -noscr -nowf -cursor arrow -bg -o "$D/vnc-$port.log" "$@" >/dev/null 2>&1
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
    --window-position=0,0 --window-size="$W,$H" --force-device-scale-factor=1 \
    --user-data-dir="$HOME/.lumina-browser" "${LUMINA_START_URL:-https://www.google.com}" \
    >"$D/chromium.log" 2>&1 &
  sleep 1
fi

# A window that Chromium remembered from an older, smaller screen is put
# back to fill this one.
if command -v xdotool >/dev/null 2>&1; then
  for w in $(xdotool search --onlyvisible --class chromium 2>/dev/null); do
    xdotool windowmove "$w" 0 0 windowsize "$w" "$W" "$H" 2>/dev/null || true
  done
fi

echo "ok ${W}x${H}"
