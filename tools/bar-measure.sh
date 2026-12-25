#!/bin/bash
# Temporary: see .github/workflows/bar-measure.yml.
set -euo pipefail
set -m
OUT="$1"; mkdir -p "$OUT"
UDID=$(xcrun simctl list devices available -j | python3 -c '
import json, re, sys
d = json.load(sys.stdin)["devices"]
best = None
for runtime, devs in d.items():
    if "iOS" not in runtime: continue
    v = tuple(int(x) for x in re.findall(r"\d+", runtime.split("iOS")[-1]))
    for dev in devs:
        n = dev["name"]
        if n.startswith("iPhone") and "Pro" in n and "Max" not in n:
            key = (v, tuple(int(x) for x in re.findall(r"\d+", n)) or (0,))
            if best is None or key > best[0]: best = (key, dev["udid"], n)
print(best[1]); print("using", best[2], file=sys.stderr)
')
xcrun simctl boot "$UDID" 2>/dev/null || true
xcrun simctl bootstatus "$UDID" -b
xcrun simctl status_bar "$UDID" override --time "9:41" --dataNetwork wifi --wifiBars 3 --batteryState charged --batteryLevel 100 || true
xcrun simctl ui "$UDID" appearance dark || true
LUMINA=build/Lumina/Debug-iphonesimulator/Lumina.app
BOT=build/LuminaBot/Debug-iphonesimulator/LuminaBot.app
xcrun simctl install "$UDID" "$LUMINA"
xcrun simctl install "$UDID" "$BOT"
L=com.example.lumina; B=com.example.luminabot
sleep 60   # let the fresh simulator settle before timing anything

args() { # variant
  case "$1" in
    today)      echo "$L -LuminaDemo YES -LuminaScreen anim-tabs -set.theme midnight -OldBar YES -Slide YES" ;;
    noslide)    echo "$L -LuminaDemo YES -LuminaScreen anim-tabs -set.theme midnight -OldBar YES -Slide NO" ;;
    newbar)     echo "$L -LuminaDemo YES -LuminaScreen anim-tabs -set.theme midnight -OldBar NO -Slide YES" ;;
    after)      echo "$L -LuminaDemo YES -LuminaScreen anim-tabs -set.theme midnight -OldBar NO -Slide NO" ;;
    bot)        echo "$B -LuminaDemo YES -BotScreen anim-tabs -set.theme midnight" ;;
  esac
}

measure() { # variant pass
  read -r -a a <<< "$(args "$1")"
  local id="${a[0]}"
  xcrun simctl terminate "$UDID" "$id" 2>/dev/null || true
  local data; data=$(xcrun simctl get_app_container "$UDID" "$id" data)
  rm -f "$data/Documents/tabs.txt"
  xcrun simctl launch "$UDID" "${a[@]}" -Rounds 4 -Pause 300 >/dev/null
  for _ in $(seq 1 150); do [ -f "$data/Documents/tabs.txt" ] && break; sleep 1; done
  cp "$data/Documents/tabs.txt" "$OUT/$1-$2.txt"
  echo "== $1 $2"; cat "$OUT/$1-$2.txt"
}

# twice each, turn about, so a slow minute on the Mac doesn't land on one variant
for pass in 1 2 3; do
  for v in today noslide newbar after bot; do measure "$v" "$pass"; done
done

record() { # variant
  read -r -a a <<< "$(args "$1")"
  xcrun simctl terminate "$UDID" "${a[0]}" 2>/dev/null || true
  local log="$OUT/.rec.log"
  xcrun simctl io "$UDID" recordVideo --codec=h264 --force "$OUT/$1.mp4" >"$log" 2>&1 &
  local rec=$!
  for _ in $(seq 1 60); do grep -q "Recording started" "$log" && break; sleep 0.5; done
  xcrun simctl launch "$UDID" "${a[@]}" -Rounds 1 -Pause 500 >/dev/null
  sleep 15
  kill -INT "$rec"
  for _ in $(seq 1 20); do kill -0 "$rec" 2>/dev/null || break; sleep 0.5; done
  kill -9 "$rec" 2>/dev/null || true
  wait "$rec" 2>/dev/null || true
  rm -f "$log"
}
for v in today after bot; do record "$v"; done
