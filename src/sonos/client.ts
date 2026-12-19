import {
  type PlayableTrack,
  type PlayerSnapshot,
  SERVICES,
  type ServiceName,
  type Speaker,
  type TransportCommand,
} from './types';
import {
  clockSeconds,
  coordinatorInfo,
  liveStreamDidl,
  localStreamUri,
  localTrackArtwork,
  localUrl,
  parseDevice,
  secondsClock,
  soapEnvelope,
  soapResult,
  text,
  topologyLocations,
  trackDidl,
  trackMetadata,
} from './xml';

export type Fetcher = typeof fetch;
const TIMEOUT = 4500;

export class SonosClient {
  private coordinator: Speaker;
  private bonded = false;
  private topologyAt = 0;
  private transportQueue: Promise<unknown> = Promise.resolve();
  private volumeQueue: Promise<unknown> = Promise.resolve();

  constructor(
    readonly speaker: Speaker,
    private readonly fetcher: Fetcher = fetch,
  ) {
    this.coordinator = speaker;
  }

  private async request(url: string, init?: RequestInit): Promise<string> {
    localUrl(url);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT);
    try {
      const options: RequestInit & { redirect: 'error' } = {
        ...init,
        redirect: 'error',
        signal: controller.signal,
      };
      const response = await this.fetcher(url, options);
      if (response.url && new URL(response.url).origin !== new URL(url).origin)
        throw new Error('The speaker redirected to an unexpected address.');
      const body = await response.text();
      // SOAP failures include actionable error codes even on HTTP 500.
      if (!response.ok && !body.includes('Fault'))
        throw new Error(
          `Speaker returned HTTP ${response.status}. Check Sonos Connection Security settings.`,
        );
      return body;
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError')
        throw new Error('The speaker took too long to respond.');
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  static async connect(location: string, fetcher: Fetcher = fetch): Promise<Speaker> {
    const temporary = new SonosClient(
      { origin: '', location, id: '', name: '', model: '', services: {} },
      fetcher,
    );
    return parseDevice(await temporary.request(location), location);
  }

  private async soap(
    speaker: Speaker,
    service: ServiceName,
    action: string,
    args: Record<string, string | number>,
  ) {
    const endpoint = speaker.services[service];
    if (!endpoint) throw new Error(`Speaker does not support ${service} controls.`);
    return soapResult(
      await this.request(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'text/xml; charset="utf-8"',
          SOAPACTION: `"${SERVICES[service]}#${action}"`,
        },
        body: soapEnvelope(SERVICES[service], action, args),
      }),
      action,
    );
  }

  async peerLocations(): Promise<string[]> {
    if (!this.speaker.services.topology) return [];
    const result = await this.soap(this.speaker, 'topology', 'GetZoneGroupState', {});
    return topologyLocations(text(result.ZoneGroupState));
  }

  private async refreshCoordinator(forceIfStale = true) {
    if (!this.speaker.services.topology) return;
    if (this.topologyAt > 0 && (!forceIfStale || Date.now() - this.topologyAt < 30000)) return;
    const result = await this.soap(this.speaker, 'topology', 'GetZoneGroupState', {});
    const info = coordinatorInfo(text(result.ZoneGroupState), this.speaker.id);
    this.bonded = info.bonded;
    this.coordinator =
      !info.location || info.location === this.speaker.location
        ? this.speaker
        : await SonosClient.connect(info.location, this.fetcher);
    this.topologyAt = Date.now();
  }

  private shouldUseGroupRendering(): boolean {
    return this.bonded && Boolean(this.coordinator.services.groupRendering);
  }

  controlEndpoints() {
    return {
      transportUrl: this.coordinator.services.transport ?? null,
      renderingUrl: this.speaker.services.rendering ?? null,
      groupRenderingUrl: this.coordinator.services.groupRendering ?? null,
      useGroupRendering: this.shouldUseGroupRendering(),
      origin: this.coordinator.origin ?? null,
    };
  }

  async snapshot(): Promise<PlayerSnapshot> {
    await this.refreshCoordinator();
    const groupRendering = this.shouldUseGroupRendering();
    const [transport, position, volume, mute, actions] = await Promise.all([
      this.soap(this.coordinator, 'transport', 'GetTransportInfo', { InstanceID: 0 }),
      this.soap(this.coordinator, 'transport', 'GetPositionInfo', { InstanceID: 0 }),
      groupRendering
        ? this.soap(this.coordinator, 'groupRendering', 'GetGroupVolume', { InstanceID: 0 })
        : this.soap(this.speaker, 'rendering', 'GetVolume', { InstanceID: 0, Channel: 'Master' }),
      groupRendering
        ? this.soap(this.coordinator, 'groupRendering', 'GetGroupMute', { InstanceID: 0 })
        : this.soap(this.speaker, 'rendering', 'GetMute', { InstanceID: 0, Channel: 'Master' }),
      this.soap(this.coordinator, 'transport', 'GetCurrentTransportActions', { InstanceID: 0 }),
    ]);
    const state = text(transport.CurrentTransportState);
    const meta = trackMetadata(text(position.TrackMetaData), this.coordinator.origin);
    const trackUri = text(position.TrackURI);
    const derivedLocalArt = localTrackArtwork(trackUri);
    const reportedDuration = clockSeconds(text(position.TrackDuration));
    return {
      state: ['PLAYING', 'PAUSED_PLAYBACK', 'STOPPED', 'TRANSITIONING'].includes(state)
        ? (state as PlayerSnapshot['state'])
        : 'UNKNOWN',
      title: meta.title,
      artist: meta.artist,
      album: meta.album,
      artwork: derivedLocalArt ?? meta.artwork,
      trackUri,
      duration: reportedDuration > 0 ? reportedDuration : meta.duration,
      position: clockSeconds(text(position.RelTime)),
      volume: Math.max(0, Math.min(100, Number(text(volume.CurrentVolume)) || 0)),
      muted: text(mute.CurrentMute) === '1',
      actions: text(actions.Actions)
        .split(',')
        .map((v) => v.trim())
        .filter(Boolean),
      updatedAt: Date.now(),
    };
  }

  private enqueueTransport(task: () => Promise<unknown>): Promise<void> {
    const next = this.transportQueue.then(task);
    this.transportQueue = next.catch(() => undefined);
    return next.then(() => undefined);
  }

  private enqueueVolume(task: () => Promise<unknown>): Promise<void> {
    const next = this.volumeQueue.then(task);
    this.volumeQueue = next.catch(() => undefined);
    return next.then(() => undefined);
  }

  transport(command: TransportCommand): Promise<void> {
    return this.enqueueTransport(async () => {
      await this.refreshCoordinator(false);
      await this.soap(
        this.coordinator,
        'transport',
        command,
        command === 'Play' ? { InstanceID: 0, Speed: 1 } : { InstanceID: 0 },
      );
    });
  }

  setVolume(volume: number): Promise<void> {
    return this.enqueueVolume(async () => {
      await this.refreshCoordinator(false);
      const desired = Math.max(0, Math.min(100, Math.round(volume)));
      if (this.shouldUseGroupRendering()) {
        await this.soap(this.coordinator, 'groupRendering', 'SetGroupVolume', {
          InstanceID: 0,
          DesiredVolume: desired,
        });
      } else {
        await this.soap(this.speaker, 'rendering', 'SetVolume', {
          InstanceID: 0,
          Channel: 'Master',
          DesiredVolume: desired,
        });
      }
    });
  }

  setMute(muted: boolean): Promise<void> {
    return this.enqueueVolume(async () => {
      await this.refreshCoordinator(false);
      const desired = muted ? 1 : 0;
      if (this.shouldUseGroupRendering()) {
        await this.soap(this.coordinator, 'groupRendering', 'SetGroupMute', {
          InstanceID: 0,
          DesiredMute: desired,
        });
      } else {
        await this.soap(this.speaker, 'rendering', 'SetMute', {
          InstanceID: 0,
          Channel: 'Master',
          DesiredMute: desired,
        });
      }
    });
  }

  seek(seconds: number): Promise<void> {
    return this.enqueueTransport(async () => {
      await this.refreshCoordinator(false);
      await this.soap(this.coordinator, 'transport', 'Seek', {
        InstanceID: 0,
        Unit: 'REL_TIME',
        Target: secondsClock(seconds),
      });
    });
  }

  playTrack(track: PlayableTrack): Promise<void> {
    return this.enqueueTransport(async () => {
      const uri = localStreamUri(track.uri);
      await this.refreshCoordinator();
      await this.soap(this.coordinator, 'transport', 'SetAVTransportURI', {
        InstanceID: 0,
        CurrentURI: uri,
        CurrentURIMetaData: trackDidl(track),
      });
      await this.soap(this.coordinator, 'transport', 'Play', { InstanceID: 0, Speed: 1 });
    });
  }

  playQueue(tracks: PlayableTrack[], startIndex = 0): Promise<void> {
    return this.enqueueTransport(async () => {
      if (tracks.length === 0) throw new Error('Choose at least one track to play.');
      const safeStart = Math.max(0, Math.min(tracks.length - 1, Math.floor(startIndex)));
      // Keep queue batches snappy on Sonos UPnP by capping to 25 tracks centered around selection.
      const windowSize = 25;
      const sliceStart = Math.max(
        0,
        Math.min(safeStart - 5, Math.max(0, tracks.length - windowSize)),
      );
      const batch = tracks.slice(sliceStart, sliceStart + windowSize);
      const batchIndex = safeStart - sliceStart;
      await this.refreshCoordinator();
      await this.soap(this.coordinator, 'transport', 'RemoveAllTracksFromQueue', {
        InstanceID: 0,
      });
      for (const track of batch) {
        const uri = localStreamUri(track.uri);
        await this.soap(this.coordinator, 'transport', 'AddURIToQueue', {
          InstanceID: 0,
          EnqueuedURI: uri,
          EnqueuedURIMetaData: trackDidl(track),
          DesiredFirstTrackNumberEnqueued: 0,
          EnqueueAsNext: 0,
        });
      }
      await this.soap(this.coordinator, 'transport', 'SetAVTransportURI', {
        InstanceID: 0,
        CurrentURI: `x-rincon-queue:${this.coordinator.id}#0`,
        CurrentURIMetaData: '',
      });
      if (batchIndex > 0) {
        await this.soap(this.coordinator, 'transport', 'Seek', {
          InstanceID: 0,
          Unit: 'TRACK_NR',
          Target: String(batchIndex + 1),
        });
      }
      await this.soap(this.coordinator, 'transport', 'Play', { InstanceID: 0, Speed: 1 });
    });
  }

  enqueueTrack(track: PlayableTrack, playNext = false): Promise<void> {
    return this.enqueueTransport(async () => {
      const uri = localStreamUri(track.uri);
      await this.refreshCoordinator();
      await this.soap(this.coordinator, 'transport', 'AddURIToQueue', {
        InstanceID: 0,
        EnqueuedURI: uri,
        EnqueuedURIMetaData: trackDidl(track),
        DesiredFirstTrackNumberEnqueued: 0,
        EnqueueAsNext: playNext ? 1 : 0,
      });
    });
  }

  playLiveStream(
    uri: string,
    title = 'Phone Audio',
    artist = 'Live from this phone',
    artwork?: string | null,
  ): Promise<void> {
    return this.enqueueTransport(async () => {
      const validated = localStreamUri(uri);
      await this.refreshCoordinator();
      await this.soap(this.coordinator, 'transport', 'SetAVTransportURI', {
        InstanceID: 0,
        CurrentURI: validated,
        CurrentURIMetaData: liveStreamDidl(validated, title, artist, 'audio/wav', artwork),
      });
      await this.soap(this.coordinator, 'transport', 'Play', { InstanceID: 0, Speed: 1 });
    });
  }
}
