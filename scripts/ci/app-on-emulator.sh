#!/bin/bash
# Runs apps/mobile/integration_test on the running emulator (cwd: apps/mobile): app-on-emulator.sh <en|ur> [roles]
set -uo pipefail
pkg=com.acadivo.app
mkdir -p build/e2e-shots
adb install -r -t -g build/app/outputs/flutter-apk/app-debug.apk || exit 1
# The driver taps "Allow" once on a real phone; here -g gives the permissions beforehand and the test's own
# install keeps them. (Granting in a loop floods the log Flutter reads on old Androids.) The van drives:
( i=0; while sleep 2; do i=$((i+1))
    adb emu geo fix "74.35$((i % 90 + 10))" 31.5204 >/dev/null 2>&1
  done ) & helper=$!
( n=0; while sleep 15; do n=$((n+1)); adb exec-out screencap -p > "build/e2e-shots/$(printf %03d $n).png" 2>/dev/null; done ) & shots=$!
adb logcat -G 16M || true
adb logcat -c || true
# `flutter test` shows the app's own lines only at the end, so the progress is read from the phone's log.
adb logcat -v raw -s flutter:V > /tmp/phone.log 2>/dev/null & phone=$!
timeout 2100 flutter test integration_test/app_test.dart -d emulator-5554 \
  --dart-define=API_BASE_URL=http://10.0.2.2:5000/api/v1 --dart-define=E2E_LANG="$1" --dart-define=E2E_ROLES="${2:-}" > /tmp/app-test.log 2>&1 & run=$!
tail -f /tmp/phone.log --pid=$run | grep --line-buffered 'E2E' & show=$!
# The first screen must come within 8 minutes; otherwise say what the phone says instead of waiting on.
for _ in $(seq 96); do grep -q 'E2E ▶' /tmp/phone.log && break; kill -0 $run 2>/dev/null || break; sleep 5; done
if ! grep -q 'E2E ▶' /tmp/phone.log; then
  echo "::error::the app test never reached the first screen"
  adb shell dumpsys activity activities | grep -E 'ResumedActivity|mFocused' | head -5
  adb shell ps -A 2>/dev/null | grep -E "$pkg" || echo "the app is not running"
  adb logcat -d | grep -iE "flutter|FATAL|AndroidRuntime|$pkg" | tail -80
  kill $run 2>/dev/null
fi
# On a failure: what the phone itself says about GPS, and no endless wait for a test that stopped.
( while kill -0 $run 2>/dev/null; do sleep 5
    grep -q 'E2E ✗' /tmp/phone.log || continue
    echo "location now: mode $(adb shell settings get secure location_mode) providers $(adb shell settings get secure location_providers_allowed)"
    adb shell dumpsys location | grep -iE 'enabled|provider|allowed' | head -30
    adb shell dumpsys package $pkg | grep -E 'LOCATION' | head
    adb logcat -d | grep -iE 'geolocator|location' | tail -40 | cut -c1-220
    sleep 120; kill $run 2>/dev/null; break
  done ) & watch=$!
wait $run
code=$?
kill $watch $helper $shots $show $phone 2>/dev/null
grep -vE '^ *$|E2E ▶' /tmp/app-test.log | tail -60
exit $code
