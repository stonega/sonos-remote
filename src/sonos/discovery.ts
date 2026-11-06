// biome-ignore lint/correctness/useReactNativePlatformComponents: This application has Android as its only build target.
import { type Permission, PermissionsAndroid, Platform } from 'react-native';
import { SonosNetwork } from '../../modules/sonos-network';
import { SonosClient } from './client';
import type { Speaker } from './types';

export async function ensureNetworkPermission(prompt = true): Promise<void> {
  if (Platform.OS !== 'android')
    throw new Error('Speaker discovery is available in the Android app.');
  if (!SonosNetwork)
    throw new Error('Install the Sonos Remote Android build to use speaker discovery.');
  if (!SonosNetwork.requiresLocalNetworkPermission()) return;
  const permission = 'android.permission.ACCESS_LOCAL_NETWORK' as Permission;
  if (await PermissionsAndroid.check(permission)) return;
  if (!prompt)
    throw new Error(
      'Allow nearby device access in Android app settings, or reconnect using speaker setup.',
    );
  const result = await PermissionsAndroid.request(permission, {
    title: 'Find your Sonos',
    message:
      'Sonos Remote needs local network access to find and control your speaker on home Wi-Fi.',
    buttonPositive: 'Continue',
    buttonNegative: 'Cancel',
  });
  if (result !== PermissionsAndroid.RESULTS.GRANTED) {
    throw new Error('Allow nearby device access in Android app settings to connect to Sonos.');
  }
}

export async function discoverSpeakers(): Promise<Speaker[]> {
  await ensureNetworkPermission();
  const locations = (await SonosNetwork?.discover(4000)) ?? [];
  const results = await Promise.allSettled(
    locations.map((location) => SonosClient.connect(location)),
  );
  const speakers = results.flatMap((result) =>
    result.status === 'fulfilled' ? [result.value] : [],
  );
  return [...new Map(speakers.map((speaker) => [speaker.id, speaker])).values()].sort((a, b) =>
    a.name.localeCompare(b.name),
  );
}
