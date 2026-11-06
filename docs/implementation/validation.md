# Validation record

Validated on 2026-11-06. The physical Sonos One was not reachable in the development environment. All playback/volume commands below targeted the clearly labeled mock speaker, never a real speaker.

## Verified

| Requirement                           | Evidence                                                                                                                                                                                                                                                              |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Installable standalone Android app    | Signed ARM64 release APK: `artifacts/sonos-remote.apk`, Android 7.0+ (min SDK 24), target SDK 37, package `com.stone.sonosremote`, version 1.0.0. APK signature verified; installation on the attached ARM64 phone verified.                                          |
| Portrait, Google Home-inspired player | APK manifest locks the phone activity to portrait. Actual emulator screenshots cover welcome, player, and light/dark themes with large controls.                                                                                                                      |
| Native local-network discovery        | The production Kotlin SSDP module ran on the emulator's Wi-Fi, completed its bounded search, and rendered the empty-result state on the isolated LAN. Successful discovery of the physical Sonos remains a hardware check.                                            |
| Playback and volume control           | The installed release app connected through real HTTP/SOAP to the mock, sent play/pause, next, mute/unmute, and slider volume changes. Protocol tests also cover seeking, clamping, serialized commands, error recovery, and playback routing to a group coordinator. |
| State synchronization                 | External mock state changes appeared in the installed app.                                                                                                                                                                                                            |
| Reconnection                          | Simulated HTTP failures cleared the app's screen-awake flag and showed a retry action; reconnecting restored the playing state and screen flag.                                                                                                                       |
| Foreground lifecycle                  | Android's display hold was released in the background. The mock's HTTP request count stayed unchanged while backgrounded. Returning to the app refreshed playback state.                                                                                              |
| Playback-driven display               | Actual Android window flags were set for playing, cleared for pause/disconnection and when disabled in Settings, and restored when enabled during playback.                                                                                                           |
| Saved preferences                     | Selected speaker and dark theme survived force-stop and relaunch; restored paused playback did not hold the screen on.                                                                                                                                                |
| Code quality                          | `bun run check`, `bun run typecheck`, and `bun test` passed. 13 deterministic tests with 51 assertions. Shell syntax and Python smoke-script compilation passed.                                                                                                      |
| Source packaging                      | The native module's Gradle file, manifest, and Kotlin source are tracked. Only the root generated Android project and native build outputs are ignored.                                                                                                               |

The full Android smoke run completed with no settings or screenshot skips:

```text
PASS: playback, volume, mute, external state, reconnect, saved speaker, foreground lifecycle, and screen-awake flags
Native discovery timeout: passed
Settings/theme UI: passed
```

It ran on an isolated Android 16 x86_64 emulator using a matching release APK. `classes.dex` and the embedded `assets/index.android.bundle` are byte-for-byte identical between that APK and the ARM64 phone APK. Only the native CPU libraries differ. The app uses its production network client; there is no demo transport inside the app.

Phone APK SHA-256:

```text
dec84c1beeef2af672e8687742b8cd5d4f17dcc84cabef33c2ac6d5a96047c35
```

Screenshots are in `artifacts/welcome.png`, `player-paused.png`, `player-playing.png`, `player-dark.png`, and `settings-dark.png`. Build outputs and screenshots are not committed.

## Remaining hardware validation

Connect the intended remote phone and Sonos One to the same home LAN. Verify successful SSDP discovery or manual-IP connection, actual track metadata/artwork, supported playback actions, volume, and recovery after a Wi-Fi interruption. Confirm the display behavior on that phone while music is started/paused from another controller.

This requires access to the actual speaker and its Connection Security settings. Mock tests and emulator results do not prove compatibility with its current Sonos firmware. The existing Sonos system's settings were not changed.

## Reproduce

See [developer setup](setup.md) for building the phone and emulator APKs, starting the mock, port forwarding, and running the smoke script. Use an x86_64 build on an x86_64 emulator; ARM translation does not reliably support React Native's native loader. A current emulator's `-gpu lavapipe` renderer avoided a SwiftShader host crash on this Fedora system.
