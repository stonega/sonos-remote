import { SERVICES } from '../src/sonos/types';
import { escapeXml, object, parseXml, secondsClock, text } from '../src/sonos/xml';

export const MOCK_ID = 'RINCON_TEST00000001400';
export type MockQueueItem = { uri: string; metadata: string };
export type MockState = {
  playing: boolean;
  volume: number;
  muted: boolean;
  position: number;
  durationText: string;
  title: string;
  trackUri: string;
  trackMetaData: string | null;
  queue: MockQueueItem[];
  queueIndex: number;
  unavailable: boolean;
  faultAction: string | null;
};

export function deviceXml(origin: string, id = MOCK_ID) {
  const serviceNode = (name: string, type: string) =>
    `<service><serviceType>${type}</serviceType><serviceId>urn:upnp-org:serviceId:${name}</serviceId><controlURL>${origin}/${name}/Control</controlURL><eventSubURL>/${name}/Event</eventSubURL><SCPDURL>/xml/${name}.xml</SCPDURL></service>`;
  return `<?xml version="1.0"?><root xmlns="urn:schemas-upnp-org:device-1-0"><specVersion><major>1</major><minor>0</minor></specVersion><device><deviceType>urn:schemas-upnp-org:device:ZonePlayer:1</deviceType><friendlyName>Studio test speaker</friendlyName><roomName>Studio · test speaker</roomName><manufacturer>Sonos, Inc.</manufacturer><modelName>Sonos One (mock)</modelName><UDN>uuid:${id}</UDN><serviceList>${serviceNode('topology', SERVICES.topology)}</serviceList><deviceList><device><deviceType>urn:schemas-upnp-org:device:MediaRenderer:1</deviceType><friendlyName>Studio test speaker Media Renderer</friendlyName><manufacturer>Sonos, Inc.</manufacturer><modelName>Sonos One (mock)</modelName><UDN>uuid:${id}_MR</UDN><serviceList>${serviceNode('transport', SERVICES.transport)}${serviceNode('rendering', SERVICES.rendering)}${serviceNode('groupRendering', SERVICES.groupRendering)}</serviceList></device></deviceList></device></root>`;
}

export function metadataXml(title = 'Slow mornings') {
  return `<DIDL-Lite xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/"><item id="1"><dc:title>${escapeXml(title)}</dc:title><dc:creator>Sonos Remote · test speaker</dc:creator><upnp:album>Connection check</upnp:album><upnp:class>object.item.audioItem.musicTrack</upnp:class></item></DIDL-Lite>`;
}

export function topologyXml(
  memberId: string,
  coordinatorId: string,
  memberLocation: string,
  coordinatorLocation = memberLocation,
  channelMapSet = '',
) {
  const bondAttr = channelMapSet ? ` ChannelMapSet="${escapeXml(channelMapSet)}"` : '';
  return `<ZoneGroupState><ZoneGroups><ZoneGroup Coordinator="${coordinatorId}" ID="test-group"><ZoneGroupMember UUID="${memberId}" Location="${escapeXml(memberLocation)}" ZoneName="Studio"${bondAttr} />${memberId === coordinatorId ? '' : `<ZoneGroupMember UUID="${coordinatorId}" Location="${escapeXml(coordinatorLocation)}" ZoneName="Coordinator" />`}</ZoneGroup></ZoneGroups><VanishedDevices /></ZoneGroupState>`;
}

export function createMockSpeaker(port = 0, id = MOCK_ID) {
  const state: MockState = {
    playing: false,
    volume: 28,
    muted: false,
    position: 32,
    durationText: '0:04:12',
    title: 'Slow mornings',
    trackUri: 'x-sonos-test:track',
    trackMetaData: null,
    queue: [],
    queueIndex: 0,
    unavailable: false,
    faultAction: null,
  };
  const syncQueueTrack = () => {
    const item = state.queue[state.queueIndex];
    if (!item) return;
    state.trackUri = item.uri;
    state.trackMetaData = item.metadata;
    state.position = 0;
  };
  const requests: { action: string; args: Record<string, unknown> }[] = [];
  const config = {
    coordinator: null as { id: string; location: string } | null,
    channelMapSet: '',
  };
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port,
    async fetch(request) {
      const url = new URL(request.url);
      if (url.pathname === '/_test/requests') return Response.json(requests);
      if (url.pathname === '/_test/state' && request.method === 'POST') {
        const patch = await request.json();
        Object.assign(state, patch);
        return Response.json(state);
      }
      if (url.pathname === '/_test/state') return Response.json(state);
      if (state.unavailable) return new Response('Test speaker unavailable', { status: 503 });
      if (url.pathname === '/xml/device_description.xml')
        return new Response(deviceXml(url.origin, id), { headers: { 'Content-Type': 'text/xml' } });
      const action = request.headers.get('soapaction')?.replaceAll('"', '').split('#')[1];
      if (!action) return new Response('Not found', { status: 404 });
      const body = object(object(parseXml(await request.text()).Envelope).Body);
      const args = object(body[action]);
      requests.push({ action, args });
      const service =
        Object.values(SERVICES).find((value) =>
          request.headers.get('soapaction')?.includes(value),
        ) ?? SERVICES.transport;
      const response = (values: Record<string, string | number>) =>
        new Response(
          `<?xml version="1.0"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><u:${action}Response xmlns:u="${service}">${Object.entries(
            values,
          )
            .map(([key, value]) => `<${key}>${escapeXml(value)}</${key}>`)
            .join('')}</u:${action}Response></s:Body></s:Envelope>`,
          { headers: { 'Content-Type': 'text/xml' } },
        );
      const fault = () =>
        new Response(
          '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><s:Fault><faultcode>s:Client</faultcode><faultstring>UPnPError</faultstring><detail><UPnPError><errorCode>701</errorCode><errorDescription>Transition not available</errorDescription></UPnPError></detail></s:Fault></s:Body></s:Envelope>',
          { status: 500 },
        );
      if (state.faultAction === action) return fault();
      switch (action) {
        case 'GetZoneGroupState':
          return response({
            ZoneGroupState: topologyXml(
              id,
              config.coordinator?.id ?? id,
              `${url.origin}/xml/device_description.xml`,
              config.coordinator?.location,
              config.channelMapSet,
            ),
          });
        case 'GetTransportInfo':
          return response({
            CurrentTransportState: state.playing ? 'PLAYING' : 'PAUSED_PLAYBACK',
            CurrentTransportStatus: 'OK',
            CurrentSpeed: '1',
          });
        case 'GetPositionInfo':
          return response({
            Track: state.queue.length > 0 ? state.queueIndex + 1 : 1,
            TrackDuration: state.durationText,
            TrackMetaData: state.trackMetaData ?? metadataXml(state.title),
            TrackURI: state.trackUri,
            RelTime: secondsClock(state.position),
            AbsTime: 'NOT_IMPLEMENTED',
          });
        case 'GetVolume':
        case 'GetGroupVolume':
          return response({ CurrentVolume: state.volume });
        case 'GetMute':
        case 'GetGroupMute':
          return response({ CurrentMute: state.muted ? 1 : 0 });
        case 'GetCurrentTransportActions':
          return response({ Actions: 'Play,Pause,Stop,Next,Previous,Seek' });
        case 'Play':
          state.playing = true;
          return response({});
        case 'Pause':
        case 'Stop':
          state.playing = false;
          return response({});
        case 'Next':
          if (state.queue.length > 0 && state.queueIndex + 1 < state.queue.length) {
            state.queueIndex++;
            syncQueueTrack();
          } else {
            state.title = 'A new afternoon';
            state.trackMetaData = null;
            state.position = 0;
          }
          return response({});
        case 'Previous':
          if (state.queue.length > 0 && state.queueIndex > 0) {
            state.queueIndex--;
            syncQueueTrack();
          } else {
            state.title = 'Slow mornings';
            state.trackMetaData = null;
            state.position = 0;
          }
          return response({});
        case 'SetAVTransportURI': {
          const uri = text(args.CurrentURI);
          const meta = text(args.CurrentURIMetaData);
          if (uri.startsWith('x-rincon-queue:') && state.queue.length > 0) {
            state.queueIndex = 0;
            syncQueueTrack();
          } else {
            state.trackUri = uri;
            state.trackMetaData = meta || null;
            state.position = 0;
          }
          return response({});
        }
        case 'RemoveAllTracksFromQueue':
          state.queue = [];
          state.queueIndex = 0;
          return response({});
        case 'AddURIToQueue': {
          const item: MockQueueItem = {
            uri: text(args.EnqueuedURI),
            metadata: text(args.EnqueuedURIMetaData),
          };
          const asNext = text(args.EnqueueAsNext) === '1';
          if (asNext && state.queue.length > 0) {
            state.queue.splice(state.queueIndex + 1, 0, item);
          } else {
            state.queue.push(item);
          }
          return response({
            FirstTrackNumberEnqueued: state.queue.length,
            NumTracksAdded: 1,
            NewQueueLength: state.queue.length,
          });
        }
        case 'SetVolume':
        case 'SetGroupVolume':
          state.volume = Number(text(args.DesiredVolume));
          return response({});
        case 'SetMute':
        case 'SetGroupMute':
          state.muted = text(args.DesiredMute) === '1';
          return response({});
        case 'Seek':
          if (text(args.Unit) === 'TRACK_NR') {
            const trackNumber = Number(text(args.Target));
            if (trackNumber >= 1 && trackNumber <= state.queue.length) {
              state.queueIndex = trackNumber - 1;
              syncQueueTrack();
            }
          } else {
            state.position = text(args.Target)
              .split(':')
              .reduce((n, value) => n * 60 + Number(value), 0);
          }
          return response({});
        default:
          return fault();
      }
    },
  });
  const origin = `http://127.0.0.1:${server.port}`;
  return {
    state,
    requests,
    config,
    server,
    origin,
    location: `${origin}/xml/device_description.xml`,
    stop: () => server.stop(true),
  };
}
