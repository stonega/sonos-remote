import { describe, expect, test } from 'bun:test';
import { deviceXml, metadataXml, topologyXml } from '../examples/mock-speaker-lib';
import {
  clockSeconds,
  coordinatorLocation,
  deviceLocation,
  escapeXml,
  localUrl,
  parseDevice,
  parseXml,
  secondsClock,
  soapResult,
  trackMetadata,
} from '../src/sonos/xml';

describe('Sonos device descriptions and XML', () => {
  test('discovers services, room name, and player identity', () => {
    const speaker = parseDevice(
      deviceXml('http://192.168.1.50:1400'),
      'http://192.168.1.50:1400/xml/device_description.xml',
    );
    expect(speaker.name).toBe('Studio · test speaker');
    expect(speaker.id).toBe('RINCON_TEST00000001400');
    expect(speaker.services.transport).toBe('http://192.168.1.50:1400/transport/Control');
  });

  test('rejects non-Sonos devices, missing services, malformed XML and entities', () => {
    const xml = deviceXml('http://192.168.1.50:1400');
    expect(() =>
      parseDevice(
        xml.replace('Sonos, Inc.', 'Other'),
        'http://192.168.1.50:1400/xml/device_description.xml',
      ),
    ).toThrow('Sonos');
    expect(() =>
      parseDevice(
        xml.replaceAll('RenderingControl', 'NotRendering'),
        'http://192.168.1.50:1400/xml/device_description.xml',
      ),
    ).toThrow('required');
    expect(() => parseXml('<broken>')).toThrow('invalid XML');
    expect(() => parseXml('<!DOCTYPE x [<!ENTITY x "bad">]><x>&x;</x>')).toThrow('invalid XML');
  });

  test('keeps local-control URLs on the LAN and services on the selected origin', () => {
    expect(deviceLocation('192.168.1.50')).toBe(
      'http://192.168.1.50:1400/xml/device_description.xml',
    );
    expect(deviceLocation('127.0.0.1:1401')).toBe(
      'http://127.0.0.1:1401/xml/device_description.xml',
    );
    for (const value of [
      'http://8.8.8.8:1400',
      'https://192.168.1.5',
      'http://user:password@192.168.1.5',
      'file:///etc/passwd',
    ]) {
      expect(() => localUrl(value)).toThrow();
    }
    expect(() =>
      parseDevice(
        deviceXml('http://192.168.1.60:1400'),
        'http://192.168.1.50:1400/xml/device_description.xml',
      ),
    ).toThrow('service address');
  });

  test('decodes DIDL metadata without losing text and tolerates missing artwork', () => {
    expect(trackMetadata(metadataXml('A & B <live>'), 'http://192.168.1.5:1400')).toMatchObject({
      title: 'A & B <live>',
      artist: 'Sonos Remote · test speaker',
      artwork: null,
    });
    expect(trackMetadata('NOT_IMPLEMENTED', 'http://192.168.1.5:1400').title).toBe('');
    const xml = metadataXml().replace(
      '</item>',
      '<upnp:albumArtURI>/getaa?s=1&amp;u=2</upnp:albumArtURI></item>',
    );
    expect(trackMetadata(xml, 'http://192.168.1.5:1400').artwork).toBe(
      'http://192.168.1.5:1400/getaa?s=1&u=2',
    );
  });

  test('finds a grouped player’s coordinator', () => {
    expect(
      coordinatorLocation(
        topologyXml(
          'one',
          'two',
          'http://192.168.1.1:1400/xml/device_description.xml',
          'http://192.168.1.2:1400/xml/device_description.xml',
        ),
        'one',
      ),
    ).toBe('http://192.168.1.2:1400/xml/device_description.xml');
  });

  test('parses clocks and escapes SOAP arguments', () => {
    expect(clockSeconds('0:04:12')).toBe(252);
    expect(clockSeconds('NOT_IMPLEMENTED')).toBe(0);
    expect(clockSeconds('0:98:12')).toBe(0);
    expect(secondsClock(3661.9)).toBe('01:01:01');
    expect(escapeXml('a<&"')).toBe('a&lt;&amp;&quot;');
    expect(() => soapResult('<Envelope><Body /></Envelope>', 'Play')).toThrow('Unexpected');
  });
});
