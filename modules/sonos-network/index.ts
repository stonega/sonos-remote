import { requireNativeViewManager, requireOptionalNativeModule } from 'expo-modules-core';
import type { ViewStyle } from 'react-native';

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

export type WebCastState = {
  casting: boolean;
  url: string;
  title: string;
  artist: string;
  artwork: string;
  playing: boolean;
  position: number;
  duration: number;
  updatedAt: number;
  canGoBack: boolean;
  canGoForward: boolean;
  hasAudio: boolean;
  listeners: number;
};

export type LocalMediaStatus = {
  running: boolean;
  casting: boolean;
  webCasting: boolean;
  mode: 'idle' | 'local' | 'cast' | 'web';
  baseUrl: string;
  streamUrl: string;
  webStreamUrl: string;
  liveArtUrl: string;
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
  stopLiveAudioCast(): Promise<LocalMediaStatus>;
  startWebAudioCast(label: string): Promise<LocalMediaStatus>;
  stopWebAudioCast(): Promise<LocalMediaStatus>;
  setCastTarget(payload: {
    transportUrl: string | null;
    title?: string;
    artist?: string;
    artworkUrl?: string | null;
  }): Promise<void>;
  loadWebUrl(url: string): Promise<WebCastState>;
  webGoBack(): Promise<WebCastState>;
  webGoForward(): Promise<WebCastState>;
  webReload(): Promise<WebCastState>;
  webControlTransport(action: 'Play' | 'Pause' | 'Next' | 'Previous'): Promise<WebCastState>;
  webSeek(seconds: number): Promise<WebCastState>;
  getWebCastState(): Promise<WebCastState>;
  stopMediaService(): Promise<void>;
  getMediaStatus(): Promise<LocalMediaStatus>;
  updateMediaNotification(payload: MediaNotificationPayload): Promise<void>;
  clearMediaNotification(): Promise<void>;
}>('SonosNetwork');

export const SonosWebCastNativeView = SonosNetwork
  ? requireNativeViewManager<{ initialUrl?: string; style?: ViewStyle }>('SonosNetwork')
  : null;
