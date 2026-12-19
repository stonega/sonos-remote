import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { type PlayableTrack, SERVICES, type Speaker } from './types';

type XmlObject = Record<string, unknown>;
const parser = new XMLParser({
  ignoreAttributes: false,
  removeNSPrefix: true,
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: true,
});

export function object(value: unknown): XmlObject {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as XmlObject)
    : {};
}

export function text(value: unknown): string {
  if (typeof value === 'string' || typeof value === 'number') return String(value);
  return String(object(value)['#text'] ?? '');
}

export function list(value: unknown): unknown[] {
  return value === undefined || value === null ? [] : Array.isArray(value) ? value : [value];
}

export function parseXml(xml: string): XmlObject {
  if (
    xml.length > 2_000_000 ||
    /<!DOCTYPE|<!ENTITY/i.test(xml) ||
    XMLValidator.validate(xml) !== true
  ) {
    throw new Error('The speaker returned invalid XML.');
  }
  return object(parser.parse(xml));
}

export function escapeXml(value: string | number): string {
  return String(value).replace(
    /[<>&"']/g,
    (character) =>
      ({
        '<': '&lt;',
        '>': '&gt;',
        '&': '&amp;',
        '"': '&quot;',
        "'": '&apos;',
      })[character] ?? character,
  );
}

export function localUrl(input: string): URL {
  const url = new URL(input);
  const parts = url.hostname.split('.').map(Number);
  const valid = parts.length === 4 && parts.every((p) => Number.isInteger(p) && p >= 0 && p <= 255);
  const [a, b] = parts;
  const local =
    valid &&
    (a === 10 ||
      a === 127 ||
      (a === 192 && b === 168) ||
      (a === 172 && b !== undefined && b >= 16 && b <= 31) ||
      (a === 169 && b === 254));
  if (url.protocol !== 'http:' || !local || url.username || url.password) {
    throw new Error('Use a local IPv4 address on your home Wi-Fi.');
  }
  return url;
}

export function deviceLocation(address: string): string {
  const value = address.trim();
  const url = localUrl(
    value.startsWith('http://') ? value : `http://${value.includes(':') ? value : `${value}:1400`}`,
  );
  return `${url.origin}/xml/device_description.xml`;
}

function collectServices(deviceNode: XmlObject): XmlObject[] {
  const services = list(object(deviceNode.serviceList).service).map(object);
  for (const nested of list(object(deviceNode.deviceList).device)) {
    services.push(...collectServices(object(nested)));
  }
  return services;
}

export function parseDevice(xml: string, location: string): Speaker {
  const url = localUrl(location);
  const root = object(parseXml(xml).root);
  const device = object(root.device);
  if (
    !text(device.deviceType).includes(':ZonePlayer:') ||
    !/sonos/i.test(text(device.manufacturer))
  ) {
    throw new Error('This address did not respond as a Sonos speaker.');
  }
  const services: Speaker['services'] = {};
  for (const service of collectServices(device)) {
    for (const [key, type] of Object.entries(SERVICES)) {
      const serviceKey = key as keyof typeof SERVICES;
      if (!services[serviceKey] && text(service.serviceType) === type) {
        const endpoint = localUrl(new URL(text(service.controlURL), url.origin).toString());
        if (endpoint.origin !== url.origin) throw new Error('Invalid Sonos service address.');
        services[serviceKey] = endpoint.toString();
      }
    }
  }
  if (!services.transport || !services.rendering)
    throw new Error('This speaker does not expose the required local controls.');
  const id = text(device.UDN).replace(/^uuid:/, '');
  if (!id) throw new Error('This speaker did not provide an identifier.');
  return {
    id,
    name: text(device.roomName) || text(device.friendlyName) || 'Sonos',
    model: text(device.modelName) || 'Sonos speaker',
    origin: url.origin,
    location: url.toString(),
    services,
  };
}

export function soapEnvelope(
  service: string,
  action: string,
  args: Record<string, string | number>,
): string {
  return `<?xml version="1.0" encoding="utf-8"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body><u:${action} xmlns:u="${service}">${Object.entries(
    args,
  )
    .map(([key, value]) => `<${key}>${escapeXml(value)}</${key}>`)
    .join('')}</u:${action}></s:Body></s:Envelope>`;
}

export function soapResult(xml: string, action: string): XmlObject {
  const body = object(object(parseXml(xml).Envelope).Body);
  if (body.Fault) {
    const fault = object(body.Fault);
    const error = object(object(fault.detail).UPnPError);
    const code = text(error.errorCode);
    throw new Error(
      `Sonos ${code || 'error'}: ${text(error.errorDescription) || text(fault.faultstring) || 'command unavailable'}`,
    );
  }
  if (!(`${action}Response` in body)) throw new Error('Unexpected response from the speaker.');
  return object(body[`${action}Response`]);
}

export function clockSeconds(value: string): number {
  const match = /^(\d+):([0-5]\d):([0-5]\d)(?:\.\d+)?$/.exec(value.trim());
  return match ? Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]) : 0;
}

export function secondsClock(seconds: number): string {
  const n = Math.max(0, Math.floor(seconds));
  return [Math.floor(n / 3600), Math.floor(n / 60) % 60, n % 60]
    .map((v) => String(v).padStart(2, '0'))
    .join(':');
}

export function trackMetadata(xml: string, origin: string) {
  const empty = { title: '', artist: '', album: '', artwork: null as string | null, duration: 0 };
  if (!xml || xml === 'NOT_IMPLEMENTED') return empty;
  const metadata = object(list(object(parseXml(xml)['DIDL-Lite']).item)[0]);
  const art = text(metadata.albumArtURI);
  let artwork: string | null = null;
  if (art) {
    try {
      const url = new URL(art, origin);
      if (url.protocol === 'https:' || (url.protocol === 'http:' && url.origin === origin)) {
        artwork = url.toString();
      } else if (url.protocol === 'http:') {
        artwork = localUrl(url.toString()).toString();
      }
    } catch {
      artwork = null;
    }
  }
  const res = object(list(metadata.res)[0]);
  return {
    title: text(metadata.title),
    artist: text(metadata.creator) || text(metadata.artist) || text(metadata.streamContent),
    album: text(metadata.album),
    artwork,
    duration: clockSeconds(text(res['@_duration'])),
  };
}

export function topologyLocations(xml: string): string[] {
  const parsed = parseXml(xml);
  const state = object(parsed.ZoneGroupState ?? parsed);
  const groups = object(state.ZoneGroups ?? state);
  const locations = new Set<string>();
  for (const value of list(groups.ZoneGroup)) {
    const group = object(value);
    for (const raw of list(group.ZoneGroupMember)) {
      const member = object(raw);
      if (text(member['@_Invisible']) === '1') continue;
      const location = text(member['@_Location']);
      if (!location) continue;
      try {
        locations.add(localUrl(location).toString());
      } catch {
        // Ignore invalid or non-local locations from topology metadata.
      }
    }
  }
  return [...locations];
}

export function localStreamUri(input: string): string {
  if (input.startsWith('x-rincon-mp3radio://')) {
    const httpEquivalent = `http://${input.slice('x-rincon-mp3radio://'.length)}`;
    localUrl(httpEquivalent);
    return input;
  }
  return localUrl(input).toString();
}

export function localTrackArtwork(trackUri: string): string | null {
  if (!trackUri) return null;
  try {
    const url = localUrl(trackUri);
    const match = /^(\/s\/[a-f0-9]+)\/track\/(\d+)\.[a-z0-9]+$/i.exec(url.pathname);
    if (!match) return null;
    return `${url.origin}${match[1]}/art/${match[2]}.jpg`;
  } catch {
    return null;
  }
}

export function trackDidl(track: PlayableTrack): string {
  const uri = localStreamUri(track.uri);
  const mime = track.mimeType || 'audio/mpeg';
  const durationAttr = track.duration > 0 ? ` duration="${secondsClock(track.duration)}"` : '';
  const art = track.artwork ? localUrl(track.artwork).toString() : null;
  return (
    '<DIDL-Lite xmlns:dc="http://purl.org/dc/elements/1.1/" ' +
    'xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/" ' +
    'xmlns:r="urn:schemas-rinconnetworks-com:metadata-1-0/" ' +
    'xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/">' +
    `<item id="${escapeXml(track.id)}" parentID="-1" restricted="true">` +
    `<dc:title>${escapeXml(track.title || 'Untitled')}</dc:title>` +
    (track.artist ? `<dc:creator>${escapeXml(track.artist)}</dc:creator>` : '') +
    (track.album ? `<upnp:album>${escapeXml(track.album)}</upnp:album>` : '') +
    (art ? `<upnp:albumArtURI>${escapeXml(art)}</upnp:albumArtURI>` : '') +
    '<upnp:class>object.item.audioItem.musicTrack</upnp:class>' +
    `<res protocolInfo="http-get:*:${escapeXml(mime)}:DLNA.ORG_OP=01;DLNA.ORG_CI=0"${durationAttr}>${escapeXml(uri)}</res>` +
    '</item></DIDL-Lite>'
  );
}

export function liveStreamDidl(
  uri: string,
  title: string,
  artist = 'Phone Audio',
  mimeType = 'audio/wav',
  artwork?: string | null,
): string {
  const validated = localStreamUri(uri);
  const isRadio = validated.startsWith('x-rincon-mp3radio://');
  const itemClass = isRadio
    ? 'object.item.audioItem.audioBroadcast'
    : 'object.item.audioItem.musicTrack';
  const protocolInfo =
    mimeType === 'audio/wav'
      ? 'http-get:*:audio/wav:DLNA.ORG_PN=WAV;DLNA.ORG_OP=01;DLNA.ORG_CI=0;DLNA.ORG_FLAGS=01700000000000000000000000000000'
      : `http-get:*:${escapeXml(mimeType)}:*`;
  let safeArtwork: string | null = null;
  if (artwork) {
    try {
      const parsed = new URL(artwork);
      if (parsed.protocol === 'https:') {
        safeArtwork = parsed.toString();
      } else if (parsed.protocol === 'http:') {
        safeArtwork = localUrl(parsed.toString()).toString();
      }
    } catch {
      safeArtwork = null;
    }
  }
  return (
    '<DIDL-Lite xmlns:dc="http://purl.org/dc/elements/1.1/" ' +
    'xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/" ' +
    'xmlns:r="urn:schemas-rinconnetworks-com:metadata-1-0/" ' +
    'xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/">' +
    '<item id="phone-live-cast" parentID="-1" restricted="true">' +
    `<dc:title>${escapeXml(title || 'Phone Audio')}</dc:title>` +
    `<dc:creator>${escapeXml(artist)}</dc:creator>` +
    (safeArtwork ? `<upnp:albumArtURI>${escapeXml(safeArtwork)}</upnp:albumArtURI>` : '') +
    `<upnp:class>${itemClass}</upnp:class>` +
    `<res protocolInfo="${protocolInfo}">${escapeXml(validated)}</res>` +
    '</item></DIDL-Lite>'
  );
}

export function coordinatorInfo(
  xml: string,
  playerId: string,
): { location: string | null; bonded: boolean } {
  const parsed = parseXml(xml);
  const state = object(parsed.ZoneGroupState ?? parsed);
  const groups = object(state.ZoneGroups ?? state);
  for (const value of list(groups.ZoneGroup)) {
    const group = object(value);
    const members = list(group.ZoneGroupMember).map(object);
    const matched = members.find((member) => text(member['@_UUID']) === playerId);
    if (!matched) continue;
    const coordinator = members.find(
      (member) => text(member['@_UUID']) === text(group['@_Coordinator']),
    );
    const bonded = Boolean(
      text(matched['@_ChannelMapSet']) || text(coordinator?.['@_ChannelMapSet']),
    );
    return {
      location: coordinator ? localUrl(text(coordinator['@_Location'])).toString() : null,
      bonded,
    };
  }
  return { location: null, bonded: false };
}

export function coordinatorLocation(xml: string, playerId: string): string | null {
  return coordinatorInfo(xml, playerId).location;
}
