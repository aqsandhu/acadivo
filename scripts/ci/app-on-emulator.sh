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
adb logcat -c
timeout 2700 flutter test integration_test/app_test.dart -d emulator-5554 \
  --dart-define=API_BASE_URL=http://10.0.2.2:5000/api/v1 --dart-define=E2E_LANG="$1" > /tmp/app-test.log 2>&1 & run=$!
tail -f /tmp/app-test.log --pid=$run & show=$!
# The first screen must come within 6 minutes; otherwise say what the phone says instead of waiting on.
for _ in $(seq 72); do grep -q 'E2E ▶' /tmp/app-test.log && break; kill -0 $run 2>/dev/null || break; sleep 5; done
if ! grep -q 'E2E ▶' /tmp/app-test.log; then
  echo "::error::the app test never reached the first screen"
  adb shell dumpsys activity activities | grep -E 'ResumedActivity|mFocused' | head -5
  adb shell ps -A 2>/dev/null | grep -E "$pkg" || echo "the app is not running"
  adb logcat -d | grep -iE "flutter|FATAL|AndroidRuntime|$pkg" | tail -80
  kill $run 2>/dev/null
fi
wait $run
code=$?
kill $helper $shots $show 2>/dev/null
exit $code
