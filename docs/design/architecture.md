# Sonos Remote architecture

Standalone Android application: Expo/React Native and TypeScript, Uniwind/Tailwind v4, Bun, Biome. Native networking, local media serving, and system audio capture live in a local Expo Kotlin module (`modules/sonos-network/`). No account, hosted backend, or cloud credentials are needed.

## Data flow

Portrait UI → controller hooks → Sonos client → HTTP/SOAP on the home LAN.
Android SSDP discovery → device description → remembered speaker selection.
Phone audio → local HTTP server in Android foreground service → Sonos UPnP `AVTransport` (`SetAVTransportURI` / Sonos queue).

The selected player owns volume/mute. Playback and queuing commands follow its group coordinator discovered through ZoneGroupTopology, so a grouped Sonos One can be controlled and streamed to without breaking stereo pairs or groups. Parse SOAP and DIDL metadata using fast-xml-parser with namespace removal, explicit text handling, and no entity fetching. Restrict device, service, and phone media endpoints to local IPv4 addresses.

Foreground polling refreshes playback state, metadata, and volume; retries use a bounded backoff. Backgrounding stops polling while the Android foreground streaming service (when active) stays alive with a Wi-Fi lock and a persistent Stop notification. Re-entering the app refreshes playback and local service state. A fresh PLAYING state enables screen keep-awake; pause/stop or stale/disconnected state releases it.

### Local music & live phone audio casting

- **Local music library**: Queries Android `MediaStore` (`READ_MEDIA_AUDIO` on Android 13+, `READ_EXTERNAL_STORAGE` on Android ≤12) for Sonos-compatible formats (MP3, FLAC, M4A/AAC, WAV, OGG, WMA). Files and extracted artwork are served over a per-session tokenized HTTP endpoint (`/s/<token>/track/<id>.<ext>` with HTTP Range/206 seeking, `/s/<token>/art/<id>.jpg`) restricted to private IPv4 LAN clients. Playback pushes batches into the coordinator's native Sonos queue (`RemoveAllTracksFromQueue` / `AddURIToQueue` / `x-rincon-queue:<id>#0`), enabling native Next/Previous and background track advance.
- **Live phone audio casting**: On Android 10+, requests `MediaProjection` consent and uses `AudioPlaybackCapture` (`RECORD_AUDIO` permission is required by Android for `AudioRecord`, though the microphone is never opened) inside a `mediaProjection` foreground service. Captures 44.1 kHz 16-bit stereo PCM (`USAGE_MEDIA`, `USAGE_GAME`, `USAGE_UNKNOWN`) and streams either over UPnP HTTP chunked WAV (`/s/<token>/live.wav`) or directly over AirPlay 2.
- **AirPlay 2 transport (experimental)**: Pure-Kotlin AirPlay 2 sender (`AirPlayCrypto.kt`, `AirPlay2Client.kt`, `LocalAudioDecoder.kt`) implementing HAP transient pairing (3072-bit SRP-6a + HKDF-SHA-512), ChaCha20-Poly1305 encrypted RTSP/bplist control, NTP timing server, UDP control sync/retransmission, DMAP metadata/artwork, and encrypted 44.1 kHz big-endian LPCM (`ct=1`) RTP streaming for both local files (decoded via `MediaExtractor`/`MediaCodec`) and live phone audio capture. Users can toggle between `AirPlay 2` and `UPnP` in the player's Phone Audio card.
- **Notification & lock screen media controls**: `MediaNotificationManager` registers a native Android `MediaSession` + `Notification.MediaStyle` with track metadata, cached artwork bitmap, seekable playback position/duration, and `VolumeProvider` remote volume control (disabled while live-casting phone audio). Notification/lock-screen actions execute UPnP SOAP directly from Kotlin in `SonosCastService` so playback and seeking work even while the app UI is backgrounded or locked.

SSDP (IPv4-bound Wi-Fi multicast socket plus subnet broadcast) runs alongside Android `NsdManager` mDNS (`_sonos._tcp.`) with a short-lived multicast lock, bounded discovery time with early settle once speakers reply, and guaranteed cleanup. Device description parsing traverses both the root `ZonePlayer:1` service list and nested `deviceList` sub-devices (such as `MediaRenderer:1`), and discovered speakers expand household peers through `ZoneGroupTopology`. Manual IP entry is a fallback for routers that filter multicast. Android HTTP cleartext permission is required for the legacy LAN interface. Local network runtime permission is requested only when both OS and target SDK require it.

## Compatibility and limits

Sonos's UPnP interface is unsupported by the vendor. Validate compatibility and Connection Security settings on the real speaker. Do not silently switch to the public cloud API: it requires OAuth and a different deployment design. Disable unsupported transport actions for radio/live sources. The screen-awake feature operates while the app is visible and does not launch or unlock the phone automatically.

Live HTTP audio streaming to Sonos incurs Sonos's built-in multi-room buffering delay (typically ~1–2 seconds), which works well for music, podcasts, and background listening but causes lip-sync lag for interactive video/gaming. Android's `AudioPlaybackCapture` only captures apps that allow playback capture (`allowAudioPlaybackCapture` enabled); DRM-restricted apps output silence, and Android does not permit third-party apps to independently mute the phone speaker without affecting capture on all devices.

## Verification

Deterministic tests use realistic XML fixtures and a local HTTP mock speaker covering playback, volume, queuing, DIDL generation, and live stream URIs. An installable APK is built locally; Android device smoke tests cover startup, portrait layout, mock control, foreground/background transitions, and screen flags. Real Sonos discovery, local HTTP audio pull, live capture, and firmware behavior must be validated on physical hardware and reported separately from mock tests.
