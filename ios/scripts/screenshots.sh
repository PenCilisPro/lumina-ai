#!/bin/bash
# Captures the app's main screens in the iOS Simulator, in screenshot
# mode (see ios/Lumina/Core/DemoMode.swift).
#   ios/scripts/screenshots.sh <path to Lumina.app> <output folder>
# Used by .github/workflows/ios-screenshots.yml; runs on any Mac with Xcode.
set -euo pipefail

APP="$1"
OUT="$2"
BUNDLE_ID=$(/usr/libexec/PlistBuddy -c "Print CFBundleIdentifier" "$APP/Info.plist")
mkdir -p "$OUT"

# Newest iPhone Pro simulator (a non-Max model, so the shot is phone-sized).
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
xcrun simctl install "$UDID" "$APP"

# The home screen in light and dark, so both app icons can be checked
# next to Apple's own.
for look in light dark; do
  xcrun simctl ui "$UDID" appearance "$look" || true
  sleep 4
  xcrun simctl io "$UDID" screenshot --type=png "$OUT/home-screen-$look.png" && echo "captured home-screen-$look"
done

shot() { # theme screen [extra launch arguments]
  local theme="$1" screen="$2"
  shift 2
  xcrun simctl terminate "$UDID" "$BUNDLE_ID" 2>/dev/null || true
  xcrun simctl ui "$UDID" appearance "$([ "$theme" = light ] && echo light || echo dark)" || true
  xcrun simctl launch "$UDID" "$BUNDLE_ID" -LuminaDemo YES -LuminaScreen "$screen" -set.theme "$theme" "$@" >/dev/null
  # the greeting types itself in and sheets slide up: let them settle
  # (SETTLE: longer on a slow Mac)
  sleep "${SETTLE:-6}"
  xcrun simctl io "$UDID" screenshot --type=png "$OUT/${screen}-${theme}.png"
  echo "captured ${screen}-${theme}"
}

# When the checks stop early: what the app's crash report says.
crashed() {
  sleep 8
  for f in $(ls -t "$HOME"/Library/Logs/DiagnosticReports/*.ips 2>/dev/null | head -2); do
    echo "CRASH REPORT $f"
    python3 - "$f" <<'PY' || head -c 3000 "$f"
import json, sys
d = json.loads(open(sys.argv[1]).read().split("\n", 1)[1])
print(d.get("procName"), d.get("exception"), d.get("termination"), d.get("asi"))
t = next((t for t in d.get("threads", []) if t.get("triggered")), {})
images = d.get("usedImages", [])
for f in t.get("frames", [])[:30]:
    print("  ", images[f["imageIndex"]].get("name"), f.get("symbol"), f.get("sourceFile", ""), f.get("sourceLine", ""))
PY
  done
}

# The home screen: in English, Thai and Vietnamese, and with the keyboard up.
home() {
  mkdir -p "$OUT/home"
  for lang in en th vi; do
    xcrun simctl spawn "$UDID" defaults write "$BUNDLE_ID" AppleLanguages -array "$lang"
    for theme in lumina-dark light; do
      shot "$theme" welcome
      mv "$OUT/welcome-${theme}.png" "$OUT/home/welcome-${lang}-${theme}.png"
    done
    shot light welcome-typing
    mv "$OUT/welcome-typing-light.png" "$OUT/home/typing-${lang}.png"
  done
  xcrun simctl spawn "$UDID" defaults delete "$BUNDLE_ID" AppleLanguages
}

# Just a few screens, in both looks: ONLY="home chat tasks" (the workflow's
# "only" box). Finishes in a few minutes instead of the full run.
if [ "${ONLY:-}" = home ]; then home; exit 0; fi
if [ -n "${ONLY:-}" ]; then
  for theme in midnight light; do
    for screen in $ONLY; do
      case "$screen" in selftest) ;; *-thai) shot "$theme" "$screen" -AppleLanguages "(th)" -AppleLocale th_TH ;; *) shot "$theme" "$screen" ;; esac
    done
  done
  # and the checks, when they're named too: ONLY="chat selftest"
  case " $ONLY " in *" selftest "*)
    xcrun simctl terminate "$UDID" "$BUNDLE_ID" 2>/dev/null || true
    xcrun simctl launch --console-pty "$UDID" "$BUNDLE_ID" -LuminaDemo YES -LuminaScreen selftest -HangUpTests "$PWD/test/hang-up.json" | tee "$OUT/selftest.txt" || true
    grep -q "SELFTEST PASS" "$OUT/selftest.txt" || { crashed; exit 1; } ;;
  esac
  exit 0
fi

home

# Signed out: the welcome screen, and each step of signing in with email.
mkdir -p "$OUT/signin"
for theme in lumina-dark light; do
  for screen in signin signin-email signin-password signin-new signin-sent; do
    shot "$theme" "$screen"
    mv "$OUT/${screen}-${theme}.png" "$OUT/signin/${screen}-${theme}.png"
  done
done

# Five small features (Dec 22). First, so they're captured even if a later
# step runs long. The checks print what failed; "SELFTEST PASS" is needed.
mkdir -p "$OUT/small-features"
# Closed first: still open from the last picture, it would never start the
# checks, and this would wait until the run's time is up.
xcrun simctl terminate "$UDID" "$BUNDLE_ID" 2>/dev/null || true
xcrun simctl launch --console-pty "$UDID" "$BUNDLE_ID" -LuminaDemo YES -LuminaScreen selftest -HangUpTests "$PWD/test/hang-up.json" | tee "$OUT/small-features/selftest.txt" || true
grep -q "SELFTEST PASS" "$OUT/small-features/selftest.txt" || { crashed; exit 1; }
for theme in lumina-dark light; do
  for screen in lock settings-lock settings-appearance settings-chat read-aloud; do
    shot "$theme" "$screen"
    mv "$OUT/${screen}-${theme}.png" "$OUT/small-features/${screen}-${theme}.png"
  done
done
# Changing the app icon for real: iOS's note about it, then the Home Screen.
shot lumina-dark icon-live
mv "$OUT/icon-live-lumina-dark.png" "$OUT/small-features/"
xcrun simctl terminate "$UDID" "$BUNDLE_ID" || true
sleep 3
xcrun simctl io "$UDID" screenshot --type=png "$OUT/small-features/icon-live-home-screen.png" || true
ios/scripts/lock-live.sh "$UDID" "$BUNDLE_ID" -LuminaScreen "$OUT/small-features" || true

# Claude Duet-style Settings (Dec 21) and the + menu with its pages and the
# / skills list (Dec 22), in every theme. First, so they're
# captured even if a later step runs long.
mkdir -p "$OUT/duet"
for theme in lumina-dark midnight light; do
  for screen in settings settings-appearance attach attach-more attach-skills attach-ultra models-effort plugins slash; do
    shot "$theme" "$screen"
    mv "$OUT/${screen}-${theme}.png" "$OUT/duet/${screen}-${theme}.png"
  done
done
for screen in welcome chat attach models drawer settings; do
  shot lumina-dark "$screen"
done
# Activity rows, commands, files, the mic and calls (Dec 22).
mkdir -p "$OUT/activity"
for theme in midnight light; do
  for screen in chat-activity chat-activity-open chat-command chat-files chat-file-open mic call call-listening; do
    shot "$theme" "$screen"
    mv "$OUT/${screen}-${theme}.png" "$OUT/activity/${screen}-${theme}.png"
  done
done
# Memory (Dec 21): Settings › Memory and a reply with "Memory updated".
mkdir -p "$OUT/memory"
for theme in lumina-dark midnight light; do
  for screen in settings-memory chat-memory; do
    shot "$theme" "$screen"
    mv "$OUT/${screen}-${theme}.png" "$OUT/memory/${screen}-${theme}.png"
  done
done
# A message written without a connection
for theme in lumina-dark light; do shot "$theme" chat-waiting; done
for screen in welcome chat attach; do
  shot light "$screen"
done
for screen in welcome chat attach; do
  shot midnight "$screen"
done
# Chat with a skill installed from the marketplace (the chip above the box)
shot lumina-dark chat -set.skill frontend-design
shot lumina-dark plugins

# Lumina Code: the terminal with a skill on, the + menu, and the model and
# effort sheet.
for screen in code code-add code-model code-vm code-vm-screen; do
  shot lumina-dark "$screen" -set.codeSkill frontend-design
done
shot light code-add -set.codeSkill frontend-design

# Creations (the tab that replaced Bot), a page opened from it, a document,
# Images inside it, the sidebar with Library and Get Lumina Bot, and Library.
for screen in creations creations-page creations-doc creations-images library library-images library-image library-skills get-bot; do
  shot lumina-dark "$screen"
done
for screen in creations creations-page drawer library library-images; do
  shot light "$screen"
done
shot midnight creations

# The chosen theme on every screen (Dec 12): Midnight and Light across the
# tabs, sidebar, sheets, Settings and its pages, and Schedule.
mkdir -p "$OUT/themes"
for theme in midnight light; do
  for screen in chat drawer models code code-model creations library tasks tasks-new \
                settings settings-general settings-appearance settings-chat settings-ai settings-language; do
    shot "$theme" "$screen"
    mv "$OUT/${screen}-${theme}.png" "$OUT/themes/${screen}-${theme}.png"
  done
done
# Switching the theme while Settings › Appearance is open (starts in Lumina
# Dark, switches to Midnight after 2.5 s): the page stays open.
shot lumina-dark settings-switch
mv "$OUT/settings-switch-lumina-dark.png" "$OUT/themes/settings-switch-to-midnight.png"
# Text size: Extra large in a chat.
shot midnight chat -set.textSize xlarge
mv "$OUT/chat-midnight.png" "$OUT/themes/chat-xlarge-midnight.png"
