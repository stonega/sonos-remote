#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

if [[ -n "${SONOS_JAVA_HOME:-}" ]]; then
  export JAVA_HOME="$SONOS_JAVA_HOME"
elif [[ -z "${JAVA_HOME:-}" && -d "$HOME/.jdks/jbr-17.0.14" ]]; then
  export JAVA_HOME="$HOME/.jdks/jbr-17.0.14"
fi
export ANDROID_HOME="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-$HOME/Android/Sdk}}"
export PATH="${JAVA_HOME:+$JAVA_HOME/bin:}$ANDROID_HOME/platform-tools:$PATH"
export NODE_ENV=production

bunx expo prebuild --platform android --no-install
pushd android >/dev/null
# A release variant embeds JS; the generated debug key is for personal sideloading only.
./gradlew :app:assembleRelease "-PreactNativeArchitectures=${SONOS_ANDROID_ARCHITECTURES:-arm64-v8a}" \
  "-Dorg.gradle.jvmargs=${SONOS_GRADLE_JVMARGS:--Xmx3072m -XX:MaxMetaspaceSize=1024m}" \
  --max-workers=2 --console=plain
popd >/dev/null
mkdir -p artifacts
cp android/app/build/outputs/apk/release/app-release.apk "artifacts/${SONOS_APK_NAME:-sonos-remote.apk}"
printf 'APK: %s/artifacts/%s\n' "$PWD" "${SONOS_APK_NAME:-sonos-remote.apk}"
