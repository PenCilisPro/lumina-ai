#!/bin/bash
# Captures Lumina Bot's screens in the iOS Simulator, in screenshot mode
# (see ios-bot/LuminaBot/Core/DemoMode.swift).
#   ios-bot/scripts/screenshots.sh <path to LuminaBot.app> <output folder>
# Used by .github/workflows/ios-bot-screenshots.yml; runs on any Mac with Xcode.
set -euo pipefail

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

APP="$1"
OUT="$2"
BUNDLE_ID=$(/usr/libexec/PlistBuddy -c "Print CFBundleIdentifier" "$APP/Info.plist")
mkdir -p "$OUT"

# Newest iPhone Pro simulator (not a Max, so the shot is phone-sized).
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

shot() { # theme screen [more launch arguments]
  local theme="$1" screen="$2"
  shift 2
  xcrun simctl terminate "$UDID" "$BUNDLE_ID" 2>/dev/null || true
  xcrun simctl ui "$UDID" appearance "$([ "$theme" = light ] && echo light || echo dark)" || true
  xcrun simctl launch "$UDID" "$BUNDLE_ID" -LuminaDemo YES -BotScreen "$screen" -set.theme "$theme" "$@" >/dev/null
  # let sheets slide up and the avatar settle (SETTLE: longer on a slow Mac)
  sleep "${SETTLE:-6}"
  xcrun simctl io "$UDID" screenshot --type=png "$OUT/${screen}-${theme}.png"
  echo "captured ${screen}-${theme}"
}

# Contacts, texts and directions (Dec 25): the checks, and the cards in
# English and Thai. The person added here is made up.
phone_tools() {
  local out="$OUT/phone-tools" theme screen lang
  mkdir -p "$out"
  printf 'BEGIN:VCARD\nVERSION:3.0\nN:;พี่ใหม่;;;\nFN:พี่ใหม่\nTEL;TYPE=CELL:(212) 555-0155\nEND:VCARD\n' > "$out/one.vcf"
  xcrun simctl addmedia "$UDID" "$out/one.vcf" && sleep 5
  rm "$out/one.vcf"
  xcrun simctl terminate "$UDID" "$BUNDLE_ID" 2>/dev/null || true
  xcrun simctl privacy "$UDID" grant contacts "$BUNDLE_ID"
  xcrun simctl launch --console-pty "$UDID" "$BUNDLE_ID" -LuminaDemo YES -BotScreen phone-selftest | tee "$out/selftest.txt" || true
  for theme in midnight light; do
    for screen in phone-ask phone-contact phone-text phone-text-choose phone-directions; do
      shot "$theme" "$screen"
      shot "$theme" "$screen-thai" -AppleLanguages "(th)" -AppleLocale th_TH
    done
  done
  # What the card says when you didn't allow contacts.
  xcrun simctl privacy "$UDID" revoke contacts "$BUNDLE_ID"
  for lang in en th; do
    shot light phone-live-contact -AppleLanguages "($lang)"
    mv "$OUT/phone-live-contact-light.png" "$out/phone-denied-$lang.png"
  done
  mv "$OUT"/phone-*.png "$out/"
  grep -q "SELFTEST PASS" "$out/selftest.txt" || { crashed; exit 1; }
}

# The real things behind those cards, only when asked for (ONLY="phone-live"):
# iOS's contact card, Maps, some contacts only, and iOS's question. The
# question comes last: it stays on the screen until the Simulator restarts,
# and it follows the Simulator's language, not the app's.
phone_live() {
  local out="$OUT/phone-tools" theme lang
  live() { shot light phone-live-contact "${@:2}"; mv "$OUT/phone-live-contact-light.png" "$out/$1.png"; }
  mkdir -p "$out"
  xcrun simctl privacy "$UDID" grant contacts "$BUNDLE_ID"
  for theme in midnight light; do
    shot "$theme" phone-live-card
    shot "$theme" phone-live-text
    shot "$theme" settings-device
  done
  xcrun simctl privacy "$UDID" grant location com.apple.Maps || true
  xcrun simctl location "$UDID" set 13.7650,100.5381 || true
  shot light phone-live-directions
  xcrun simctl terminate "$UDID" com.apple.Maps 2>/dev/null || true
  xcrun simctl privacy "$UDID" grant contacts-limited "$BUNDLE_ID" && live phone-limited-en || true
  for lang in en th; do
    if [ "$lang" = th ]; then
      xcrun simctl spawn "$UDID" defaults write -g AppleLanguages -array th
      xcrun simctl shutdown "$UDID" && xcrun simctl boot "$UDID" && xcrun simctl bootstatus "$UDID" -b
    fi
    xcrun simctl privacy "$UDID" reset contacts "$BUNDLE_ID"
    live "phone-permission-$lang"
  done
  mv "$OUT"/phone-*.png "$OUT"/settings-device-*.png "$out/"
}

# Just a few screens, in both looks: ONLY="home chat tasks" (the workflow's
# "only" box). Finishes in a few minutes instead of the full run.
if [ -n "${ONLY:-}" ]; then
  for theme in midnight light; do
    for screen in $ONLY; do
      case "$screen" in *selftest|phone-tools|phone-live) ;; *-thai) shot "$theme" "$screen" -AppleLanguages "(th)" -AppleLocale th_TH ;; *) shot "$theme" "$screen" ;; esac
    done
  done
  # and the checks, when they're named too: ONLY="attach task-selftest"
  for screen in $ONLY; do
    case "$screen" in phone-tools) phone_tools; continue ;; phone-live) phone_live; continue ;; *selftest) ;; *) continue ;; esac
    xcrun simctl terminate "$UDID" "$BUNDLE_ID" 2>/dev/null || true
    xcrun simctl launch --console-pty "$UDID" "$BUNDLE_ID" -LuminaDemo YES -BotScreen "$screen" -HangUpTests "$PWD/test/hang-up.json" | tee "$OUT/$screen.txt" || true
    grep -q "SELFTEST PASS" "$OUT/$screen.txt" || { crashed; exit 1; }
  done
  exit 0
fi
record() { # theme screen seconds
  local theme="$1" screen="$2" secs="$3"
  xcrun simctl terminate "$UDID" "$BUNDLE_ID" 2>/dev/null || true
  xcrun simctl ui "$UDID" appearance "$([ "$theme" = light ] && echo light || echo dark)" || true
  xcrun simctl io "$UDID" recordVideo --codec=h264 --force "$OUT/${screen}-${theme}.mp4" &
  local rec=$!
  sleep 1
  xcrun simctl launch "$UDID" "$BUNDLE_ID" -LuminaDemo YES -BotScreen "$screen" -set.theme "$theme" >/dev/null
  sleep "$secs"
  kill -INT "$rec" 2>/dev/null || true
  wait "$rec" 2>/dev/null || true
  echo "recorded ${screen}-${theme}"
}

# Tasks talking to each other (Dec 22): the checks (the app's own code with
# made-up replies), the list, both chats, the editor, what was passed on, and
# a recording of one task asking another.
mkdir -p "$OUT/between-tasks"
# Quit it first: launching an app that is still open ignores the arguments,
# so the checks would never run and this would wait forever.
xcrun simctl terminate "$UDID" "$BUNDLE_ID" 2>/dev/null || true
xcrun simctl launch --console-pty "$UDID" "$BUNDLE_ID" -LuminaDemo YES -BotScreen task-selftest | tee "$OUT/between-tasks/selftest.txt" || true
grep -q "SELFTEST PASS" "$OUT/between-tasks/selftest.txt" || { crashed; exit 1; }
for theme in midnight light; do
  for screen in task-list task-new task-pack task-trip task-edit task-shared; do
    shot "$theme" "$screen"
    mv "$OUT/${screen}-${theme}.png" "$OUT/between-tasks/${screen}-${theme}.png"
  done
  record "$theme" task-demo 19 || true
  mv "$OUT/task-demo-${theme}.mp4" "$OUT/between-tasks/" 2>/dev/null || true
done

phone_tools

# Files a companion made (Dec 24): the checks, the cards, and files opened.
mkdir -p "$OUT/files"
xcrun simctl terminate "$UDID" "$BUNDLE_ID" 2>/dev/null || true
xcrun simctl launch --console-pty "$UDID" "$BUNDLE_ID" -LuminaDemo YES -BotScreen file-selftest | tee "$OUT/files/selftest.txt" || true
grep -q "SELFTEST PASS" "$OUT/files/selftest.txt" || { crashed; exit 1; }
for theme in midnight light; do
  for screen in files files-thai files-office file-writing file-open file-open-thai file-open-docx-thai file-open-xlsx file-open-pptx file-open-csv-thai file-open-html; do
    shot "$theme" "$screen"
    mv "$OUT/${screen}-${theme}.png" "$OUT/files/${screen}-${theme}.png"
  done
done

# Jobs with files on a computer (Dec 24): the checks and the card.
mkdir -p "$OUT/work"
xcrun simctl terminate "$UDID" "$BUNDLE_ID" 2>/dev/null || true
xcrun simctl launch --console-pty "$UDID" "$BUNDLE_ID" -LuminaDemo YES -BotScreen work-selftest | tee "$OUT/work/selftest.txt" || true
grep -q "SELFTEST PASS" "$OUT/work/selftest.txt" || { crashed; exit 1; }
for theme in midnight light; do
  for screen in work-ask work-delete work-done-thai work-setup; do
    shot "$theme" "$screen"
    mv "$OUT/${screen}-${theme}.png" "$OUT/work/${screen}-${theme}.png"
  done
done

# Five small features (Dec 22). First, so they're captured even if a later
# step runs long. The checks print what failed; "SELFTEST PASS" is needed.
mkdir -p "$OUT/small-features"
xcrun simctl terminate "$UDID" "$BUNDLE_ID" 2>/dev/null || true
xcrun simctl launch --console-pty "$UDID" "$BUNDLE_ID" -LuminaDemo YES -BotScreen selftest -HangUpTests "$PWD/test/hang-up.json" | tee "$OUT/small-features/selftest.txt" || true
grep -q "SELFTEST PASS" "$OUT/small-features/selftest.txt" || { crashed; exit 1; }
for theme in midnight light; do
  for screen in lock settings-lock settings-look search search-jump message-actions message-actions-mine edit-message; do
    shot "$theme" "$screen"
    mv "$OUT/${screen}-${theme}.png" "$OUT/small-features/${screen}-${theme}.png"
  done
done
# Changing the app icon for real: iOS's note about it, then the Home Screen.
shot midnight icon-live
mv "$OUT/icon-live-midnight.png" "$OUT/small-features/"
xcrun simctl terminate "$UDID" "$BUNDLE_ID" || true
sleep 3
xcrun simctl io "$UDID" screenshot --type=png "$OUT/small-features/icon-live-home-screen.png" || true
ios/scripts/lock-live.sh "$UDID" "$BUNDLE_ID" -BotScreen "$OUT/small-features" || true

# Claude Duet-style You (Settings) with its pages, the + menu, and the
# icon-only tab bar (on home and tasks), in every theme. First, so they're
# captured even if a later step runs long.
mkdir -p "$OUT/duet"
for theme in midnight lumina-dark light; do
  for screen in settings attach attach-more attach-model attach-skills slash home tasks settings-look settings-sound settings-model settings-bottom; do
    shot "$theme" "$screen"
    mv "$OUT/${screen}-${theme}.png" "$OUT/duet/${screen}-${theme}.png"
  done
done

# Lumi, the app's character: the one-time hello, and Lumi on home.
for theme in midnight light; do
  shot "$theme" meet-lumi
done

for screen in home chat message-actions emoji-picker reply reply-compose report group group-edit group-call call-thai device runs attach connectors skills models call tasks todo-edit companions companion-edit companion-shape companion-look companion-colour settings settings-device settings-bottom signin; do
  shot midnight "$screen"
done
for screen in home chat message-actions emoji-picker group device companion-shape companion-look companion-colour attach connectors models call tasks settings settings-device settings-bottom; do
  shot light "$screen"
done
for screen in chat; do
  shot lumina-dark "$screen"
done
# The thinking slider in the + menu, at Low, High and Extra High, and in a group.
mkdir -p "$OUT/thinking-slider"
for theme in midnight light; do
  for screen in attach attach-thinking attach-thinking-max group-thinking; do
    shot "$theme" "$screen"
    mv "$OUT/${screen}-${theme}.png" "$OUT/thinking-slider/${screen}-${theme}.png"
  done
done
# Memory (Dec 21): You › Memory, the row on You, and "Saved to memory" in a chat.
mkdir -p "$OUT/memory"
for theme in midnight light; do
  for screen in settings-memory chat-memory; do
    shot "$theme" "$screen"
    mv "$OUT/${screen}-${theme}.png" "$OUT/memory/${screen}-${theme}.png"
  done
done
# A message written without a connection
for theme in midnight light; do shot "$theme" chat-waiting; done
# Activity rows (Dec 22): a search, a command that ran, one running.
mkdir -p "$OUT/activity"
for theme in midnight light; do
  shot "$theme" activity
  mv "$OUT/activity-${theme}.png" "$OUT/activity/"
done
# Lumi working on the VM's screen, and the live screen sheet.
for screen in screen-task vm-screen; do
  shot midnight "$screen"
done

# The call's Live Activity: the app's own drawing of all three layouts,
# then the real compact Dynamic Island with a call running behind Settings.
shot midnight live-activity
shot midnight settings-siri

# 1.4: bubbles and swipe to reply, calls folded into one row with their own
# transcript page and history, @ tags in groups, and Settings > Sound.
for screen in swipe-reply group-callrow group-transcript group-history group-mention settings-sound; do
  shot midnight "$screen"
done
for screen in swipe-reply group-callrow; do
  shot light "$screen"
done

# 1.5: the mic beside Send while it listens, the companion's tapback on your
# message (in chat), and the call voice row in Settings > Sound.
shot midnight composer-mic
shot light composer-mic
# A file waiting to send in a group chat.
shot midnight group-attach

# 1.6: the voice picker, the theme section, a call ringing, what a call
# added (on the call and in the chat afterwards).
for screen in settings-voices settings-look call-ringing call-added call-actions; do
  shot midnight "$screen"
done
shot light call-actions


# 1.7: the daily check-in. Lumi texting first in the chat, and its
# Settings section with the next message written and waiting.
for screen in checkin settings-checkin; do
  shot midnight "$screen"
  shot light "$screen"
done

# 1.6 recordings: send (bubble rises, typing dots, reply streams in) and a
# theme change that stays put.
record midnight send-demo 10 || true
record light send-demo 10 || true
record midnight theme-demo 7 || true
shot midnight theme-demo
xcrun simctl terminate "$UDID" "$BUNDLE_ID" 2>/dev/null || true
xcrun simctl launch "$UDID" "$BUNDLE_ID" -LuminaDemo YES -BotScreen call-island -set.theme midnight >/dev/null
sleep 6
xcrun simctl launch "$UDID" com.apple.Preferences >/dev/null || true
sleep 4
xcrun simctl io "$UDID" screenshot --type=png "$OUT/island-compact-real.png" && echo "captured island-compact-real"

# Dec 22: a second message sent while Lumi is still replying (it waits, then
# one reply answers it), a question about something new answered from a web
# search ("Looking it up") and replies written in from the top.
mkdir -p "$OUT/dec22"
for theme in midnight light; do
  record "$theme" send-queue 11 || true
  record "$theme" search-demo 9 || true
  mv "$OUT/send-queue-${theme}.mp4" "$OUT/search-demo-${theme}.mp4" "$OUT/dec22/" 2>/dev/null || true
done

# Talking in the chat (Dec 24): the small companion over the chat, what's
# said as bubbles with the voice icon, Thai with English, something added.
mkdir -p "$OUT/talk"
for theme in midnight light; do
  for screen in call call-thai call-auto call-added group-call settings-voices; do
    shot "$theme" "$screen"
    mv "$OUT/${screen}-${theme}.png" "$OUT/talk/${screen}-${theme}.png"
  done
done

# Changing a message, then asking for another version of the reply.
for theme in midnight light; do
  record "$theme" edit-demo 14 || true
  mv "$OUT/edit-demo-${theme}.mp4" "$OUT/small-features/" 2>/dev/null || true
done
