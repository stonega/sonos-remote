# Use your phone as a Sonos remote

Install `artifacts/sonos-remote.apk` on an Android 7.0+ phone with a 64-bit ARM processor. Android may ask you to allow installation from your file manager. The app works by itself after installation; your computer does not need to stay on.

1. Connect the phone to the same home Wi-Fi network as the Sonos One.
2. Open **Sonos Remote** and tap **Connect my Sonos**.
3. Tap **Find my Sonos**. If Android requests nearby-device/local-network access, allow it.
4. Select your room. If discovery cannot find it, use **Connect by IP address**. Find the IP in the Sonos app's system information or your router's device list.

The player shows the speaker's current music. Use play/pause, previous/next, mute, and the volume slider. Live radio and some music sources do not allow every action; unavailable controls are disabled. Music plays on the Sonos, and changes from its buttons or another controller appear here automatically.

The display stays in portrait mode. With **Settings → Stay with the music** enabled, the screen stays on while the app is visible and the speaker is playing. Pausing, stopping, leaving the app, or losing the connection releases this setting and your normal Android screen timeout takes over. Starting playback while the phone is locked does not unlock the phone.

Choose Light, Dark, or Follow phone settings in Settings. The last speaker and your display preferences are saved on the phone. Use Change speaker or Forget this speaker to change the connection.

## Connection problems

- Check the phone and speaker are on the same LAN; guest Wi-Fi/client isolation and VPN routing may prevent local access.
- Try the speaker's IP address if your router blocks multicast discovery.
- In the Sonos app, review Account → Privacy & Security → Connection Security. The app uses the legacy UPnP interface; disabling UPnP prevents this controller from working. Authentication and guest-access settings may also affect third-party control. The app does not change these settings.
- If you denied Android's network permission, allow it in Android Settings → Apps → Sonos Remote → Permissions.
- Sonos's UPnP interface is unsupported. Firmware changes may affect compatibility. The app does not fall back to a cloud login.

This is an independent personal controller, not a Sonos product.
