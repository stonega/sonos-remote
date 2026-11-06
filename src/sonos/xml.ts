import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { SERVICES, type Speaker } from './types';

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
  for (const item of list(object(device.serviceList).service)) {
    const service = object(item);
    for (const [key, type] of Object.entries(SERVICES)) {
      if (text(service.serviceType) === type) {
        const endpoint = localUrl(new URL(text(service.controlURL), url.origin).toString());
        if (endpoint.origin !== url.origin) throw new Error('Invalid Sonos service address.');
        services[key as keyof typeof SERVICES] = endpoint.toString();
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
  const match = /^(\d+):([0-5]\d):([0-5]\d)$/.exec(value);
  return match ? Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]) : 0;
}

export function secondsClock(seconds: number): string {
  const n = Math.max(0, Math.floor(seconds));
  return [Math.floor(n / 3600), Math.floor(n / 60) % 60, n % 60]
    .map((v) => String(v).padStart(2, '0'))
    .join(':');
}

export function trackMetadata(xml: string, origin: string) {
  const empty = { title: '', artist: '', album: '', artwork: null as string | null };
  if (!xml || xml === 'NOT_IMPLEMENTED') return empty;
  const metadata = object(list(object(parseXml(xml)['DIDL-Lite']).item)[0]);
  const art = text(metadata.albumArtURI);
  let artwork: string | null = null;
  if (art) {
    const url = new URL(art, origin);
    if (url.protocol === 'https:' || (url.protocol === 'http:' && url.origin === origin))
      artwork = url.toString();
  }
  return {
    title: text(metadata.title),
    artist: text(metadata.creator) || text(metadata.artist),
    album: text(metadata.album),
    artwork,
  };
}

export function coordinatorLocation(xml: string, playerId: string): string | null {
  const parsed = parseXml(xml);
  const state = object(parsed.ZoneGroupState ?? parsed);
  const groups = object(state.ZoneGroups ?? state);
  for (const value of list(groups.ZoneGroup)) {
    const group = object(value);
    const members = list(group.ZoneGroupMember).map(object);
    if (!members.some((member) => text(member['@_UUID']) === playerId)) continue;
    const coordinator = members.find(
      (member) => text(member['@_UUID']) === text(group['@_Coordinator']),
    );
    return coordinator ? localUrl(text(coordinator['@_Location'])).toString() : null;
  }
  return null;
}
