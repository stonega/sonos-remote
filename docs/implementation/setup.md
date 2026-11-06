# Developer setup

Use Bun and Node 22+, an Android SDK, and the JDK required by the pinned Expo Android build. `ANDROID_HOME` should point to the SDK. This app contains a custom native module and needs its own Android build; Expo Go cannot perform SSDP discovery.

1. `bun install`
2. `bun run prebuild`
3. `bun run android` to install a development build on a selected device.
4. `bun run start` for subsequent JavaScript development.

`bun run build:apk` builds a standalone installable APK with its JavaScript bundle embedded. The script places it in `artifacts/`. See README for the exact artifact name and installation command.

Quality checks: `bun run check`, `bun run typecheck`, `bun test`.

For a real-device smoke test, install a fresh build, start the mock speaker and forwarding below, then run `python3 scripts/smoke-android.py`. It uses adb UI automation to check playback, volume, mute, external state updates, disconnection recovery, themes, and actual Android screen-awake flags. Screenshots are saved to `artifacts/`. It expects the welcome screen and never controls a real speaker. Set `SONOS_ADB_SERIAL` when several Android devices are connected.

If the standard adb hierarchy dump cannot reach an idle state, optionally install `uiautomator2==3.7.1` in an isolated Python environment and run with `SONOS_UI_DRIVER=uiautomator2`. Set `SONOS_SKIP_SCREENSHOTS=1` on a shared phone. `SONOS_SKIP_SETTINGS=1` skips settings/theme UI steps if another window obstructs the header. These skips are printed in the result; they do not count as passed checks. The test stops if it detects that another app has taken foreground focus.

On an isolated emulator LAN with no physical Sonos devices, `SONOS_TEST_DISCOVERY=1` also checks the native SSDP timeout and empty-result state. Normal real-device runs omit this option. Use a dedicated device while the test runs.

For an x86_64 emulator, build a matching APK instead of relying on ARM translation:

```sh
SONOS_ANDROID_ARCHITECTURES=x86_64 SONOS_APK_NAME=sonos-remote-emulator.apk bun run build:apk
adb -s emulator-5582 install -r artifacts/sonos-remote-emulator.apk
adb -s emulator-5582 reverse tcp:1400 tcp:1400
SONOS_ADB_SERIAL=emulator-5582 SONOS_TEST_DISCOVERY=1 python3 scripts/smoke-android.py
```

The phone APK remains `artifacts/sonos-remote.apk`. A current Android emulator with `-gpu lavapipe` worked around a host SwiftShader crash on this Fedora system. The emulator version and graphics mode are development environment settings; they do not change the app.

Use `bun run mock:speaker` to run a local UPnP speaker for manual testing. USB devices can reach it using `adb reverse tcp:1400 tcp:1400`, then manual speaker IP `127.0.0.1`. This mock is a test tool, not proof of actual Sonos compatibility.

Native files under `android/` are generated and ignored. Persist Android changes through `app.json`, `plugins/`, or `modules/sonos-network/`.
