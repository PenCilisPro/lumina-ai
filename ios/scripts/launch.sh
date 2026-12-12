#!/bin/bash
# Records an app's launch in the iOS Simulator: the system launch screen,
# then the branded splash (Views/LaunchSplash.swift in each app), then the
# first screen. Cold launches only, in screenshot mode, so no sign-in.
#   ios/scripts/launch.sh <path to .app> <output name> [launch arguments]
# Output: <name>.mp4, <name>-slow.mp4 (quarter speed) and <name>.gif in $OUT
# (default: recordings). Used by .github/workflows/ios-loading.yml.
set -euo pipefail
# Job control on: without it, background jobs ignore SIGINT and
# recordVideo would never stop and save its file.
set -m

APP="$1"
NAME="$2"
shift 2
OUT="${OUT:-recordings}"
BUNDLE_ID=$(/usr/libexec/PlistBuddy -c "Print CFBundleIdentifier" "$APP/Info.plist")
mkdir -p "$OUT"

# Newest iPhone Pro simulator, as in screenshots.sh.
UDID=$(xcrun simctl list devices available -j | python3 -c '
import json, re, sys
d = json.load(sys.stdin)["devices"]
best = None
for runtime, devs in d.items():
    if "iOS" not in runtime:
        continue
    v = tuple(int(x) for x in re.findall(r"\d+", runtime.split("iOS")[-1]))
    for dev in devs:
        n = dev["name"]
        if n.startswith("iPhone") and "Pro" in n and "Max" not in n:
            num = tuple(int(x) for x in re.findall(r"\d+", n)) or (0,)
            key = (v, num)
            if best is None or key > best[0]:
                best = (key, dev["udid"], n, runtime)
if not best:
    sys.exit("no iPhone Pro simulator found")
print(best[1])
print("using", best[2], best[3], file=sys.stderr)
')

xcrun simctl boot "$UDID" 2>/dev/null || true
xcrun simctl bootstatus "$UDID" -b
xcrun simctl status_bar "$UDID" override --time "9:41" --dataNetwork wifi --wifiMode active \
  --wifiBars 3 --cellularMode active --cellularBars 4 --batteryState charged --batteryLevel 100 || true
xcrun simctl ui "$UDID" appearance dark || true
if [ "${REDUCE_MOTION:-0}" = 1 ]; then
  xcrun simctl spawn "$UDID" defaults write com.apple.Accessibility ReduceMotionEnabled -bool YES || true
else
  xcrun simctl spawn "$UDID" defaults write com.apple.Accessibility ReduceMotionEnabled -bool NO || true
fi
# A fresh install, so the system shows this build's launch screen.
xcrun simctl uninstall "$UDID" "$BUNDLE_ID" 2>/dev/null || true
xcrun simctl install "$UDID" "$APP"
# Home screen first, so the launch is a real cold start from Springboard.
xcrun simctl launch "$UDID" com.apple.springboard >/dev/null 2>&1 || true
sleep 2

log="$OUT/.${NAME}.log"
# Start the recorder first and wait until it says it is recording, then
# launch, so the launch screen is in the video.
xcrun simctl io "$UDID" recordVideo --codec=h264 --force "$OUT/${NAME}.mp4" >"$log" 2>&1 &
rec=$!
for _ in $(seq 1 60); do grep -q "Recording started" "$log" && break; sleep 0.5; done
sleep 0.6
xcrun simctl launch "$UDID" "$BUNDLE_ID" -LuminaDemo YES "$@" >/dev/null
sleep 4
kill -INT "$rec"
for _ in $(seq 1 20); do kill -0 "$rec" 2>/dev/null || break; sleep 0.5; done
kill -9 "$rec" 2>/dev/null || true
wait "$rec" 2>/dev/null || true
cat "$log"; rm -f "$log"
xcrun simctl terminate "$UDID" "$BUNDLE_ID" 2>/dev/null || true

if command -v ffmpeg >/dev/null; then
  # Quarter speed, to see each step of an animation that lasts about a second.
  ffmpeg -loglevel error -y -i "$OUT/${NAME}.mp4" -vf "setpts=4*PTS" -an "$OUT/${NAME}-slow.mp4" || true
  ffmpeg -loglevel error -y -i "$OUT/${NAME}.mp4" \
    -vf "fps=30,scale=360:-1:flags=lanczos,split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=sierra2_4a" \
    "$OUT/${NAME}.gif" || true
fi
echo "recorded ${NAME}"
