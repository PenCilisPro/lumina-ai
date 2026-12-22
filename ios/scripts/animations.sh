#!/bin/bash
# Records the app's small animations in the iOS Simulator, in screenshot
# mode (see ios/Lumina/Core/DemoMode.swift). Each anim-* screen plays its
# animation a few times by itself, so no taps are needed.
#   ios/scripts/animations.sh <path to Lumina.app> <output folder>
# Used by .github/workflows/ios-animations.yml; runs on any Mac with Xcode.
set -euo pipefail
# Job control on: without it, background jobs ignore SIGINT and
# recordVideo would never stop and save its file.
set -m

APP="$1"
OUT="$2"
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
xcrun simctl install "$UDID" "$APP"

record() { # screen seconds [extra launch arguments]
  local screen="$1" secs="$2"
  shift 2
  local log="$OUT/.${screen}.log"
  xcrun simctl terminate "$UDID" "$BUNDLE_ID" 2>/dev/null || true
  # Start the recorder first and wait until it says it is recording (the first
  # one can take several seconds), then launch, so nothing is missed.
  xcrun simctl io "$UDID" recordVideo --codec=h264 --force "$OUT/${screen}.mp4" >"$log" 2>&1 &
  local rec=$!
  for _ in $(seq 1 60); do grep -q "Recording started" "$log" && break; sleep 0.5; done
  xcrun simctl launch "$UDID" "$BUNDLE_ID" -LuminaDemo YES -LuminaScreen "$screen" -set.theme midnight "$@" >/dev/null
  sleep "$secs"
  kill -INT "$rec"
  # Give it a moment to write the file; never hang the run.
  for _ in $(seq 1 20); do kill -0 "$rec" 2>/dev/null || break; sleep 0.5; done
  kill -9 "$rec" 2>/dev/null || true
  wait "$rec" 2>/dev/null || true
  cat "$log"; rm -f "$log"
  # A GIF too, so it shows inline in a pull request.
  if command -v ffmpeg >/dev/null; then
    ffmpeg -loglevel error -y -i "$OUT/${screen}.mp4" \
      -vf "fps=24,scale=360:-1:flags=lanczos,split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=sierra2_4a" \
      "$OUT/${screen}.gif" || true
  fi
  echo "recorded ${screen}"
}

record anim-tabs 11
record anim-chips 14
record anim-plus 11
record anim-send 12
record anim-copy 12
# Lumi popping up for a call, and an activity row counting.
record call-demo 11
record chat-activity 8
