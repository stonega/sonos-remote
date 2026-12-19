# Use your phone as a Sonos remote

Install `artifacts/sonos-remote.apk` on an Android 7.0+ phone with a 64-bit ARM processor (Android 10+ is required for live phone audio casting). Android may ask you to allow installation from your file manager. The app works by itself after installation; your computer does not need to stay on.

1. Connect the phone to the same home Wi-Fi network as the Sonos One.
2. Open **Sonos Remote** and tap **Connect my Sonos**.
3. Tap **Find my Sonos**. If Android requests nearby-device/local-network access, allow it.
4. Select your room. If discovery cannot find it, use **Connect by IP address**. Find the IP in the Sonos app's system information or your router's device list.

The player shows the speaker's current music. Use play/pause, previous/next, mute, and the volume slider. Live radio and some music sources do not allow every action; unavailable controls are disabled. Music plays on the Sonos, and changes from its buttons or another controller appear here automatically.

## Play from this phone

Once connected to a speaker, use the **Phone Audio** section below the volume control:

- **YouTube / Web (mute phone)**: Opens an in-app browser (defaulting to YouTube, with quick bookmarks for YT Music, Bilibili, and SoundCloud) that automatically starts casting web audio to your Sonos over local Wi-Fi while keeping your phone speaker silent so other apps remain unaffected. Both audio and cover art are relayed through your phone on the LAN, so Sonos does not need direct access to YouTube. Use the collapsible bottom player bar inside the browser, the main screen, or the Android notification/lock-screen controls to play/pause, skip, seek, and adjust Sonos volume; minimize the browser (`×`) to keep listening in the background.
- **Local music**: Scans audio files stored on your phone (MP3, FLAC, M4A/AAC, WAV, OGG, WMA) with embedded cover art thumbnails. Search by song, artist, or album, tap a track to play it as a Sonos queue (supporting Next/Previous and seeking), tap **+** to append a track to the Sonos queue, or use **Play all** / **Shuffle**. A low-priority Android notification keeps streaming alive in the background when you lock the screen; tap **Stop** in the app or notification when done.
- **Cast audio (YouTube, Bilibili, music apps — Android 10+)**: Captures playback audio from other apps on your phone and streams it live as lossless PCM/WAV over Wi-Fi to your Sonos. Allow audio capture permission (used only for Android's internal playback capture, never the microphone) and confirm Android's capture dialog, then switch to YouTube, Bilibili, your browser, or a music app.
  - **Notes on live casting**: Sonos buffers network audio (~1–2 seconds delay), so it works best for music, podcasts, and background video listening rather than lip-synced watching. Apps that explicitly opt out of Android's `AudioPlaybackCapture` (for example some DRM video apps) will output silence. Because Android does not let third-party apps silently disconnect the phone speaker during capture on every device, lower phone media volume (or plug in headphones / a silent Bluetooth device if muting silences capture on your phone model).

## Display and theme

The display stays in portrait mode. With **Settings → Keep screen awake** enabled, the screen stays on while the app is visible and the speaker is playing. Pausing, stopping, leaving the app, or losing the connection releases this setting and your normal Android screen timeout takes over. Starting playback while the phone is locked does not unlock the phone.

With **Settings → Notification media player** enabled (on by default), Sonos Remote displays a native Android media player card in the notification shade and lock screen with cover art, live progress/seek bar, previous/play-pause/next buttons, and remote volume support. Controls work directly with your Sonos even when the app is in the background.

Choose Light, Dark, or Follow phone settings in Settings. The last speaker and your display preferences are saved on the phone. Use Change speaker or Forget this speaker to change the connection.

## Connection problems

- Check the phone and speaker are on the same LAN; guest Wi-Fi/client isolation and VPN routing may prevent local access or block Sonos from reaching your phone's local streaming server.
- Try the speaker's IP address if your router blocks multicast discovery.
- In the Sonos app, review Account → Privacy & Security → Connection Security. The app uses the legacy UPnP interface; disabling UPnP prevents this controller from working. Authentication and guest-access settings may also affect third-party control. The app does not change these settings.
- If you denied Android's network, music library, or audio capture permission, allow it in Android Settings → Apps → Sonos Remote → Permissions.
- Sonos's UPnP interface is unsupported. Firmware changes may affect compatibility. The app does not fall back to a cloud login.

This is an independent personal controller, not a Sonos product.
