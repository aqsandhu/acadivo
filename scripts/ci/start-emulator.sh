#!/bin/bash
# Starts a headless Android emulator on a GitHub runner: scripts/ci/start-emulator.sh <api level>
set -euo pipefail
api=$1
export ANDROID_HOME=${ANDROID_HOME:-/usr/local/lib/android/sdk}
bin=$ANDROID_HOME/cmdline-tools/latest/bin
echo 'KERNEL=="kvm", GROUP="kvm", MODE="0666", OPTIONS+="static_node=kvm"' | sudo tee /etc/udev/rules.d/99-kvm4all.rules >/dev/null
sudo udevadm control --reload-rules && sudo udevadm trigger --name-match=kvm
image="system-images;android-$api;google_apis;x86_64"
(yes || true) | "$bin/sdkmanager" --licenses >/dev/null
"$bin/sdkmanager" --install platform-tools emulator "$image" >/dev/null
# avdmanager and the emulator disagree about the default folder when XDG_CONFIG_HOME is set.
export ANDROID_AVD_HOME=$HOME/.android/avd
mkdir -p "$ANDROID_AVD_HOME"
echo no | "$bin/avdmanager" create avd --force -n phone -k "$image" -d pixel_5
echo "$ANDROID_HOME/platform-tools" >> "${GITHUB_PATH:-/dev/null}"
adb=$ANDROID_HOME/platform-tools/adb
# The phone is a phone in Pakistan: "today" on it is the school's day.
nohup "$ANDROID_HOME/emulator/emulator" -avd phone -timezone Asia/Karachi -no-window -no-audio -no-boot-anim -no-snapshot \
  -gpu swiftshader_indirect -memory 3072 -cores 2 >/tmp/emulator.log 2>&1 &
timeout 180 "$adb" wait-for-device || { echo "::error::the emulator did not start"; tail -50 /tmp/emulator.log; exit 1; }
for _ in $(seq 1 150); do [ "$("$adb" shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = 1 ] && break; sleep 2; done
[ "$("$adb" shell getprop sys.boot_completed | tr -d '\r')" = 1 ] || { tail -50 /tmp/emulator.log; exit 1; }
for s in window_animation_scale transition_animation_scale animator_duration_scale; do "$adb" shell settings put global $s 1; done
# GPS on (Android 8 listens to the list of providers, newer ones to the mode).
"$adb" shell settings put secure location_providers_allowed +gps || true
"$adb" shell settings put secure location_providers_allowed +network || true
"$adb" shell settings put secure location_mode 3 || true
echo "location: mode $("$adb" shell settings get secure location_mode) providers $("$adb" shell settings get secure location_providers_allowed)"
"$adb" shell input keyevent 82 || true
echo "Android $("$adb" shell getprop ro.build.version.release) is up"
