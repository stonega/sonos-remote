import { requireOptionalNativeModule } from 'expo-modules-core';

export type LocalAudioTrack = {
  id: string;
  title: string;
  artist: string;
  album: string;
  duration: number;
  mimeType: string;
  ext: string;
  size: number;
};

export type LocalMediaStatus = {
  running: boolean;
  casting: boolean;
  airplayActive: boolean;
  transport: 'idle' | 'upnp' | 'airplay';
  airplayTrackTitle: string;
  mode: 'idle' | 'local' | 'cast';
  baseUrl: string;
  streamUrl: string;
  listeners: number;
  captureSupported: boolean;
};

export type MediaNotificationPayload = {
  title: string;
  artist: string;
  album: string;
  speakerName: string;
  artworkUrl: string | null;
  playbackState: string;
  duration: number;
  position: number;
  updatedAt: number;
  volume: number;
  muted: boolean;
  actions: string[];
  transportUrl: string | null;
  renderingUrl: string | null;
  groupRenderingUrl: string | null;
  useGroupRendering: boolean;
  origin: string | null;
  allowStartService: boolean;
};

export const SonosNetwork = requireOptionalNativeModule<{
  discover(timeoutMs: number): Promise<string[]>;
  requiresLocalNetworkPermission(): boolean;
  supportsLiveAudioCast(): boolean;
  scanLocalMusic(): Promise<LocalAudioTrack[]>;
  getArtworkPreviewBaseUrl(): Promise<string>;
  startMediaServer(label: string): Promise<LocalMediaStatus>;
  startLiveAudioCast(label: string): Promise<LocalMediaStatus>;
  startAirPlayLiveCast(host: string, label: string): Promise<LocalMediaStatus>;
  playLocalAirPlay(
    host: string,
    tracks: Array<{ id: string; title: string; artist: string; album: string; duration: number }>,
    startIndex: number,
    label: string,
  ): Promise<LocalMediaStatus>;
  stopAirPlay(): Promise<LocalMediaStatus>;
  stopLiveAudioCast(): Promise<LocalMediaStatus>;
  stopMediaService(): Promise<void>;
  getMediaStatus(): Promise<LocalMediaStatus>;
  updateMediaNotification(payload: MediaNotificationPayload): Promise<void>;
  clearMediaNotification(): Promise<void>;
}>('SonosNetwork');
