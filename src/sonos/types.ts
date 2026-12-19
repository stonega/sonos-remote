export const SERVICES = {
  transport: 'urn:schemas-upnp-org:service:AVTransport:1',
  rendering: 'urn:schemas-upnp-org:service:RenderingControl:1',
  groupRendering: 'urn:schemas-upnp-org:service:GroupRenderingControl:1',
  topology: 'urn:schemas-upnp-org:service:ZoneGroupTopology:1',
} as const;

export type ServiceName = keyof typeof SERVICES;
export type Speaker = {
  id: string;
  name: string;
  model: string;
  location: string;
  origin: string;
  services: Partial<Record<ServiceName, string>>;
};

export type PlaybackState = 'PLAYING' | 'PAUSED_PLAYBACK' | 'STOPPED' | 'TRANSITIONING' | 'UNKNOWN';
export type PlayerSnapshot = {
  state: PlaybackState;
  title: string;
  artist: string;
  album: string;
  artwork: string | null;
  trackUri: string;
  duration: number;
  position: number;
  volume: number;
  muted: boolean;
  actions: string[];
  updatedAt: number;
};

export type PlayableTrack = {
  id: string;
  uri: string;
  title: string;
  artist: string;
  album: string;
  duration: number;
  mimeType: string;
  artwork?: string | null;
};

export type TransportCommand = 'Play' | 'Pause' | 'Stop' | 'Next' | 'Previous';
export type ConnectionStatus = 'connecting' | 'connected' | 'reconnecting';
