#!/bin/bash
# Tries the Face ID lock for real in the Simulator, with iOS's own prompt
# and a made-up face (a real face can only be tried on a real iPhone).
# Called by both apps' screenshots.sh; never fails the run.
#   lock-live.sh <simulator udid> <bundle id> <-LuminaScreen|-BotScreen> <output folder>
UDID="$1"; APP_ID="$2"; ARG="$3"; OUT="$4"
mkdir -p "$OUT"
say() { xcrun simctl spawn "$UDID" notifyutil "$@"; }
snap() { xcrun simctl io "$UDID" screenshot --type=png "$OUT/$1.png" >/dev/null 2>&1 && echo "captured $1"; }

# Face ID set up on this Simulator, and allowed for the app (it asks once).
say -s com.apple.BiometricKit.enrollmentChanged 1
say -p com.apple.BiometricKit.enrollmentChanged
sqlite3 "$HOME/Library/Developer/CoreSimulator/Devices/$UDID/data/Library/TCC/TCC.db" \
  "REPLACE INTO access (service, client, client_type, auth_value, auth_reason, auth_version) VALUES ('kTCCServiceFaceID', '$APP_ID', 0, 2, 2, 1);" \
  || echo "couldn't pre-allow Face ID"

xcrun simctl ui "$UDID" appearance dark
xcrun simctl terminate "$UDID" "$APP_ID" 2>/dev/null
xcrun simctl launch "$UDID" "$APP_ID" -LuminaDemo YES "$ARG" lock-live >/dev/null
sleep 5; snap lock-live-1-asks-at-launch
say -p com.apple.BiometricKit_Sim.pearl.match
sleep 3; snap lock-live-2-unlocked
# Leave for another app, and look at the picture iOS keeps for the switcher.
xcrun simctl launch "$UDID" com.apple.Preferences >/dev/null
sleep 4
DATA=$(xcrun simctl get_app_container "$UDID" "$APP_ID" data)
KTX=$(find "$DATA/Library/SplashBoard/Snapshots" -name '*.ktx' -print0 2>/dev/null | xargs -0 ls -t 2>/dev/null | grep -v downscaled | head -1)
if [ -n "$KTX" ]; then
  sips -s format png "$KTX" --out "$OUT/lock-live-3-app-switcher-picture.png" >/dev/null 2>&1 && echo "captured the app switcher's picture" \
    || echo "couldn't convert the app switcher's picture"
else
  echo "no app switcher picture found"
fi
xcrun simctl launch "$UDID" "$APP_ID" >/dev/null
sleep 4; snap lock-live-4-asks-again
say -p com.apple.BiometricKit_Sim.pearl.nomatch
sleep 3; snap lock-live-5-wrong-face
say -p com.apple.BiometricKit_Sim.pearl.match
sleep 3; snap lock-live-6-unlocked-again
exit 0
