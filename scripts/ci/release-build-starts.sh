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
adb logcat -d | grep -E "FATAL EXCEPTION|E flutter" && exit 1
adb shell uiautomator dump /sdcard/ui.xml >/dev/null && adb shell cat /sdcard/ui.xml | grep -q "$pkg" || { echo "the app is not on the screen"; exit 1; }
echo "✓ release build opens"
