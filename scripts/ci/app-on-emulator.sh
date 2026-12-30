#!/bin/bash
# Runs apps/mobile/integration_test on the running emulator (cwd: apps/mobile): app-on-emulator.sh <en|ur>
set -uo pipefail
pkg=com.acadivo.app
mkdir -p build/e2e-shots
adb install -r -t -g build/app/outputs/flutter-apk/app-debug.apk || exit 1
# The driver taps "Allow" once on a real phone; here the permissions are given beforehand. The van drives.
( i=0; while sleep 2; do i=$((i+1))
    for p in POST_NOTIFICATIONS ACCESS_FINE_LOCATION ACCESS_COARSE_LOCATION; do adb shell pm grant $pkg android.permission.$p >/dev/null 2>&1; done
    adb emu geo fix "74.35$((i % 90 + 10))" 31.5204 >/dev/null 2>&1
  done ) & helper=$!
( n=0; while sleep 15; do n=$((n+1)); adb exec-out screencap -p > "build/e2e-shots/$(printf %03d $n).png" 2>/dev/null; done ) & shots=$!
timeout 2700 flutter test integration_test/app_test.dart -d emulator-5554 \
  --dart-define=API_BASE_URL=http://10.0.2.2:5000/api/v1 --dart-define=E2E_LANG="$1"
code=$?
kill $helper $shots 2>/dev/null
exit $code
