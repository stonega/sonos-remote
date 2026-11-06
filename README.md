# Sonos Remote

A dedicated portrait Android remote for a Sonos One. Google Home-inspired rounded cards, a quiet green palette, large playback controls, automatic reconnection, and a display that stays awake while your speaker plays.

## What it does

- Discovers Sonos over home Wi-Fi, with manual IP fallback and saved selection.
- Shows artwork, track metadata, progress, playback state, volume, and mute.
- Supports play/pause/stop, previous/next, seeking when available, and volume control.
- Routes playback to the group coordinator and volume to your selected speaker.
- Refreshes changes made by other controllers, stops polling in the background, and reconnects after failures.
- Keeps the screen awake during fresh, confirmed playback while visible; supports system/light/dark themes.
- Runs locally without a server or account. The computer is only needed for development and installation.

Sonos's legacy UPnP interface is unsupported and depends on your speaker's Connection Security settings. Real hardware compatibility must be checked separately from the included mock tests.

## Install and run

Prerequisites: Bun 1.3+, Node 22.13+, an Android SDK, and JDK 17+. The default APK targets Android 7.0+ on ARM64 phones.

```sh
bun install
bun run build:apk
adb install -r artifacts/sonos-remote.apk
adb shell am start -n com.stone.sonosremote/.MainActivity
```

The standalone APK includes its JavaScript bundle and works without Metro. The local build uses the generated debug signing key for personal sideloading; a store release requires your own release signing configuration.

Set `SONOS_JAVA_HOME` to override the build JDK. To build additional CPU architectures, set `SONOS_ANDROID_ARCHITECTURES=arm64-v8a,armeabi-v7a` when running the build script.

For development:

```sh
bun run android
bun run start
```

This custom Android app is required for SSDP discovery. Expo Go does not include the local native networking module.

## Check the code

```sh
bun run check
bun run typecheck
bun test
```

The tests run a real HTTP/SOAP client against a local simulated speaker. They cover metadata parsing, LAN endpoints, transport and volume commands, grouped playback, disconnection recovery, errors, and screen-awake policy.

## Try without a speaker

```sh
bun run mock:speaker
adb reverse tcp:1400 tcp:1400
```

In speaker setup, manually connect to `127.0.0.1`. The room is clearly labeled **Studio · test speaker**. Change mock playback externally:

```sh
curl -X POST http://127.0.0.1:1400/_test/state \
  -H 'Content-Type: application/json' \
  -d '{"playing":true,"volume":35}'
```

Forget the mock speaker and remove forwarding with `adb reverse --remove tcp:1400` after testing.

## Project map

- `src/sonos/`: device discovery, XML parsing, SOAP client, and coordinator routing.
- `src/player/`: saved settings, foreground polling, commands, and screen-awake policy.
- `src/ui/` and `src/App.tsx`: portrait interface and setup/settings screens.
- `modules/sonos-network/`: Kotlin SSDP module, bound to Wi-Fi with bounded socket/lock lifetime.
- `examples/`: runnable mock speaker.
- `tests/`: deterministic protocol, client integration, and lifecycle policy checks.

Read [architecture](docs/design/architecture.md), [developer setup](docs/implementation/setup.md), and [user instructions](docs/user/getting-started.md).

See the [validation record](docs/implementation/validation.md) for the completed Android smoke checks and remaining real-speaker checks.

## References

- [Sonos connection security](https://support.sonos.com/en-us/article/adjust-connection-security-settings)
- [Sonos cloud API architecture](https://docs.sonos.com/docs/connected-home-architecture)
- [Android local network permission](https://developer.android.com/privacy-and-security/local-network-permission)
- [Expo native modules](https://docs.expo.dev/modules/get-started/)
- [Expo KeepAwake](https://docs.expo.dev/versions/latest/sdk/keep-awake/)
- [SoCo topology protocol reference](https://github.com/SoCo/SoCo/blob/master/soco/zonegroupstate.py)
