#!/bin/bash
# Runs one feature test file of apps/mobile/integration_test on the running emulator (cwd: apps/mobile):
#   app-features-on-emulator.sh <name> <en|ur>     name = account | super | principal | office | teacher | student | parent | van | campus | alumni | cash
# Every action is done on the app's real screens and checked on the server (see integration_test/support/e2e.dart).
set -uo pipefail
name=$1
lang=${2:-en}
pkg=com.acadivo.app
mkdir -p build/e2e-shots
flutter build apk --debug --target "integration_test/features_${name}_test.dart" \
  --dart-define=API_BASE_URL=http://10.0.2.2:5000/api/v1 --dart-define=E2E_LANG="$lang" || exit 1
# -g: the permissions (location for the driver's trip) are given beforehand, as a person taps "Allow" once.
adb install -r -t -g build/app/outputs/flutter-apk/app-debug.apk || exit 1
( i=0; while sleep 2; do i=$((i+1)); adb emu geo fix "74.35$((i % 90 + 10))" 31.5204 >/dev/null 2>&1; done ) & geo=$!
( n=0; while sleep 20; do n=$((n+1)); adb exec-out screencap -p > "build/e2e-shots/${name}-$(printf %03d $n).png" 2>/dev/null; done ) & shots=$!
adb logcat -G 16M || true
adb logcat -c || true
adb logcat -v raw -s flutter:V > /tmp/phone.log 2>/dev/null & phone=$!
timeout 2400 flutter test "integration_test/features_${name}_test.dart" -d emulator-5554 \
  --dart-define=API_BASE_URL=http://10.0.2.2:5000/api/v1 --dart-define=E2E_LANG="$lang" > /tmp/app-test.log 2>&1 & run=$!
# The steps as they happen (the test's own output comes only at the end).
tail -f /tmp/phone.log --pid=$run | grep --line-buffered -E 'E2E (▶|✗|✓|  ·)' & show=$!
for _ in $(seq 96); do grep -q 'E2E ▶' /tmp/phone.log && break; kill -0 $run 2>/dev/null || break; sleep 5; done
if ! grep -q 'E2E ▶' /tmp/phone.log; then
  echo "::error::the feature test '$name' never reached the first screen"
  adb logcat -d | grep -iE "flutter|FATAL|AndroidRuntime|$pkg" | tail -80
  kill $run 2>/dev/null
fi
wait $run
code=$?
kill $geo $shots $show $phone 2>/dev/null
echo "── result rows ──"
grep -o 'E2E ROW .*' /tmp/phone.log | sed 's/^E2E ROW //' > "build/e2e-shots/${name}.${lang}.jsonl" || true
grep -c '"result":"OK"' "build/e2e-shots/${name}.${lang}.jsonl" | sed 's/^/OK: /'
grep -E '"result":"(FAULT|SKIPPED)"' "build/e2e-shots/${name}.${lang}.jsonl" | cut -c1-400 || true
grep -vE '^ *$|E2E ▶|E2E ROW' /tmp/app-test.log | tail -40
exit $code
