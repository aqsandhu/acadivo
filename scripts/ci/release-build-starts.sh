#!/bin/bash
# The shrunk release build (R8, no debug tools) installs and opens on the running emulator (cwd: apps/mobile).
set -euo pipefail
pkg=com.acadivo.app
flutter build apk --release --dart-define=API_BASE_URL=https://example.invalid/api/v1
flutter build appbundle --release --dart-define=API_BASE_URL=https://example.invalid/api/v1
ls -lh build/app/outputs/flutter-apk/app-release.apk build/app/outputs/bundle/release/app-release.aab
adb uninstall $pkg >/dev/null 2>&1 || true
adb install -g build/app/outputs/flutter-apk/app-release.apk
adb logcat -c
adb shell am start -W -n $pkg/com.acadivo.acadivo.MainActivity
sleep 20
adb shell pidof $pkg >/dev/null || { adb logcat -d | grep -A25 'FATAL EXCEPTION'; exit 1; }
if adb logcat -d | grep -E "FATAL EXCEPTION|E flutter"; then echo "::error::errors in the release build"; exit 1; fi
# (into a variable: `… | grep -q` closes the pipe early and pipefail would call that a failure)
top=$(adb shell dumpsys activity activities | grep -E 'ResumedActivity' || true)
echo "$top" | grep "$pkg" >/dev/null || { echo "::error::the app is not on the screen: $top"; exit 1; }
echo "✓ release build opens"
