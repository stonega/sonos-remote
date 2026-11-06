import {
  type PlayerSnapshot,
  SERVICES,
  type ServiceName,
  type Speaker,
  type TransportCommand,
} from './types';
import {
  clockSeconds,
  coordinatorLocation,
  localUrl,
  parseDevice,
  secondsClock,
  soapEnvelope,
  soapResult,
  text,
  trackMetadata,
} from './xml';

export type Fetcher = typeof fetch;
const TIMEOUT = 4500;

export class SonosClient {
  private coordinator: Speaker;
  private topologyAt = 0;
  private queue: Promise<unknown> = Promise.resolve();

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

  private async refreshCoordinator() {
    if (!this.speaker.services.topology || Date.now() - this.topologyAt < 15000) return;
    const result = await this.soap(this.speaker, 'topology', 'GetZoneGroupState', {});
    const location = coordinatorLocation(text(result.ZoneGroupState), this.speaker.id);
    this.coordinator =
      !location || location === this.speaker.location
        ? this.speaker
        : await SonosClient.connect(location, this.fetcher);
    this.topologyAt = Date.now();
  }

  async snapshot(): Promise<PlayerSnapshot> {
    await this.refreshCoordinator();
    const [transport, position, volume, mute, actions] = await Promise.all([
      this.soap(this.coordinator, 'transport', 'GetTransportInfo', { InstanceID: 0 }),
      this.soap(this.coordinator, 'transport', 'GetPositionInfo', { InstanceID: 0 }),
      this.soap(this.speaker, 'rendering', 'GetVolume', { InstanceID: 0, Channel: 'Master' }),
      this.soap(this.speaker, 'rendering', 'GetMute', { InstanceID: 0, Channel: 'Master' }),
      this.soap(this.coordinator, 'transport', 'GetCurrentTransportActions', { InstanceID: 0 }),
    ]);
    const state = text(transport.CurrentTransportState);
    return {
      state: ['PLAYING', 'PAUSED_PLAYBACK', 'STOPPED', 'TRANSITIONING'].includes(state)
        ? (state as PlayerSnapshot['state'])
        : 'UNKNOWN',
      ...trackMetadata(text(position.TrackMetaData), this.coordinator.origin),
      duration: clockSeconds(text(position.TrackDuration)),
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

  private enqueue(task: () => Promise<unknown>): Promise<void> {
    const next = this.queue.then(task);
    this.queue = next.catch(() => undefined);
    return next.then(() => undefined);
  }

  transport(command: TransportCommand): Promise<void> {
    return this.enqueue(async () => {
      await this.refreshCoordinator();
      await this.soap(
        this.coordinator,
        'transport',
        command,
        command === 'Play' ? { InstanceID: 0, Speed: 1 } : { InstanceID: 0 },
      );
    });
  }

  setVolume(volume: number): Promise<void> {
    return this.enqueue(() =>
      this.soap(this.speaker, 'rendering', 'SetVolume', {
        InstanceID: 0,
        Channel: 'Master',
        DesiredVolume: Math.max(0, Math.min(100, Math.round(volume))),
      }),
    );
  }

  setMute(muted: boolean): Promise<void> {
    return this.enqueue(() =>
      this.soap(this.speaker, 'rendering', 'SetMute', {
        InstanceID: 0,
        Channel: 'Master',
        DesiredMute: muted ? 1 : 0,
      }),
    );
  }

  seek(seconds: number): Promise<void> {
    return this.enqueue(async () => {
      await this.refreshCoordinator();
      await this.soap(this.coordinator, 'transport', 'Seek', {
        InstanceID: 0,
        Unit: 'REL_TIME',
        Target: secondsClock(seconds),
      });
    });
  }
}
