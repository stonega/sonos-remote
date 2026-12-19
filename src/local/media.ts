// biome-ignore lint/correctness/useReactNativePlatformComponents: This application has Android as its only build target.
import { type Permission, PermissionsAndroid, Platform } from 'react-native';
import {
  type LocalAudioTrack,
  type LocalMediaStatus,
  SonosNetwork,
} from '../../modules/sonos-network';

export { filterLocalTracks, toPlayableTrack } from './library';

const READ_MEDIA_AUDIO = 'android.permission.READ_MEDIA_AUDIO' as Permission;
const POST_NOTIFICATIONS = 'android.permission.POST_NOTIFICATIONS' as Permission;

function androidApiLevel(): number {
  return Platform.OS === 'android' ? Number(Platform.Version) : 0;
}

export async function ensureAudioLibraryPermission(): Promise<void> {
  if (Platform.OS !== 'android') return;
  const permission =
    androidApiLevel() >= 33
      ? READ_MEDIA_AUDIO
      : PermissionsAndroid.PERMISSIONS.READ_EXTERNAL_STORAGE;
  if (await PermissionsAndroid.check(permission)) return;
  const result = await PermissionsAndroid.request(permission, {
    title: 'Access local music',
    message: 'Sonos Remote reads audio files stored on your phone so it can stream them to Sonos.',
    buttonPositive: 'Allow',
    buttonNegative: 'Not now',
  });
  if (result !== PermissionsAndroid.RESULTS.GRANTED) {
    throw new Error('Allow music library access in Android Settings to browse local tracks.');
  }
}

export async function ensureNotificationPermission(): Promise<void> {
  if (Platform.OS !== 'android' || androidApiLevel() < 33) return;
  if (await PermissionsAndroid.check(POST_NOTIFICATIONS)) return;
  // Best-effort so the foreground streaming notification & Stop button appear; don't block playback if skipped.
  await PermissionsAndroid.request(POST_NOTIFICATIONS).catch(() => undefined);
}

export async function ensureLiveCastPermissions(): Promise<void> {
  if (Platform.OS !== 'android') {
    throw new Error('Phone audio casting is available in the Android app.');
  }
  const recordPermission = PermissionsAndroid.PERMISSIONS.RECORD_AUDIO;
  if (!(await PermissionsAndroid.check(recordPermission))) {
    const result = await PermissionsAndroid.request(recordPermission, {
      title: 'Capture phone audio',
      message:
        'Android requires audio capture permission to forward playback from YouTube and other apps to Sonos. Your microphone is not recorded.',
      buttonPositive: 'Allow',
      buttonNegative: 'Cancel',
    });
    if (result !== PermissionsAndroid.RESULTS.GRANTED) {
      throw new Error('Allow audio capture permission to forward phone audio to Sonos.');
    }
  }
  await ensureNotificationPermission();
}

function requireNative() {
  if (!SonosNetwork) {
    throw new Error('This feature requires the Android native build of Sonos Remote.');
  }
  return SonosNetwork;
}

export function supportsLiveAudioCast(): boolean {
  return Boolean(SonosNetwork?.supportsLiveAudioCast?.());
}

export async function scanLocalMusic(): Promise<LocalAudioTrack[]> {
  await ensureAudioLibraryPermission();
  return requireNative().scanLocalMusic();
}

export async function getArtworkPreviewBaseUrl(): Promise<string> {
  if (!SonosNetwork) return '';
  return SonosNetwork.getArtworkPreviewBaseUrl();
}

export async function startLocalMediaServer(speakerName?: string): Promise<LocalMediaStatus> {
  await ensureNotificationPermission();
  const label = speakerName
    ? `Playing local music on ${speakerName}`
    : 'Serving local music to Sonos';
  return requireNative().startMediaServer(label);
}

export async function startLiveAudioCast(speakerName?: string): Promise<LocalMediaStatus> {
  await ensureLiveCastPermissions();
  const label = speakerName
    ? `Casting phone audio to ${speakerName}`
    : 'Casting phone audio to Sonos';
  return requireNative().startLiveAudioCast(label);
}

export async function startAirPlayLiveCast(
  host: string,
  speakerName?: string,
): Promise<LocalMediaStatus> {
  await ensureLiveCastPermissions();
  const label = speakerName
    ? `AirPlay 2 · Casting to ${speakerName}`
    : 'AirPlay 2 · Casting phone audio';
  return requireNative().startAirPlayLiveCast(host, label);
}

export async function playLocalAirPlay(
  host: string,
  tracks: LocalAudioTrack[],
  startIndex: number,
  speakerName?: string,
): Promise<LocalMediaStatus> {
  await ensureNotificationPermission();
  const label = speakerName
    ? `AirPlay 2 · Playing on ${speakerName}`
    : 'AirPlay 2 · Playing local music';
  return requireNative().playLocalAirPlay(
    host,
    tracks.map((t) => ({
      id: t.id,
      title: t.title,
      artist: t.artist,
      album: t.album,
      duration: Math.round(t.duration),
    })),
    startIndex,
    label,
  );
}

export async function stopAirPlay(): Promise<LocalMediaStatus> {
  return requireNative().stopAirPlay();
}

export async function stopLiveAudioCast(): Promise<LocalMediaStatus> {
  return requireNative().stopLiveAudioCast();
}

export async function stopLocalMediaService(): Promise<void> {
  if (!SonosNetwork) return;
  await SonosNetwork.stopMediaService();
}

export async function getLocalMediaStatus(): Promise<LocalMediaStatus> {
  if (!SonosNetwork) {
    return {
      running: false,
      casting: false,
      airplayActive: false,
      transport: 'idle',
      airplayTrackTitle: '',
      mode: 'idle',
      baseUrl: '',
      streamUrl: '',
      listeners: 0,
      captureSupported: false,
    };
  }
  return SonosNetwork.getMediaStatus();
}
