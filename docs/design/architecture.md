# Sonos Remote architecture

Standalone Android application: Expo/React Native and TypeScript, Uniwind/Tailwind v4, Bun, Biome. Native networking is a local Expo Kotlin module. No account, hosted backend, music streaming engine, or cloud credentials are needed for the local-control MVP.

## Data flow

Portrait UI → controller hook → Sonos client → HTTP/SOAP on the home LAN.
Android SSDP discovery → device description → remembered speaker selection.

The selected player owns volume/mute. Playback commands follow its group coordinator discovered through ZoneGroupTopology, so a grouped Sonos One can be controlled without implementing grouping UI. Parse SOAP and DIDL metadata using fast-xml-parser with namespace removal, explicit text handling, and no entity fetching. Restrict device and service endpoints to local IP addresses and a single device origin.

Foreground polling refreshes playback state, metadata, and volume; retries use a bounded backoff. Backgrounding stops polling. Re-entering the app refreshes state. A fresh PLAYING state enables screen keep-awake; pause/stop or stale/disconnected state releases it. Power and transport state come from the speaker, not a local play-button guess.

SSDP uses a Wi-Fi-bound UDP socket, a short-lived multicast lock, bounded discovery time, and guaranteed cleanup. Manual IP entry is a fallback for routers that filter multicast. Android HTTP cleartext permission is required for the legacy LAN interface. Local network runtime permission is requested only when both OS and target SDK require it.

## Compatibility and limits

Sonos's UPnP interface is unsupported by the vendor. Validate compatibility and Connection Security settings on the real speaker. Do not silently switch to the public cloud API: it requires OAuth and a different deployment design. Disable unsupported transport actions for radio/live sources. The screen-awake feature operates while the app is visible and does not launch or unlock the phone automatically.

## Verification

Deterministic tests use realistic XML fixtures and a local HTTP mock speaker. An installable APK is built locally; Android device smoke tests cover startup, portrait layout, mock control, foreground/background transitions, and screen flags. Real Sonos discovery and firmware behavior must be reported separately from mock tests.
