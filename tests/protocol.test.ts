import { describe, expect, test } from 'bun:test';
import { deviceXml, metadataXml, topologyXml } from '../examples/mock-speaker-lib';
import { filterLocalTracks, toPlayableTrack } from '../src/local/library';
import {
  clockSeconds,
  coordinatorLocation,
  deviceLocation,
  escapeXml,
  liveStreamDidl,
  localStreamUri,
  localTrackArtwork,
  localUrl,
  parseDevice,
  parseXml,
  secondsClock,
  soapResult,
  topologyLocations,
  trackDidl,
  trackMetadata,
} from '../src/sonos/xml';

describe('Sonos device descriptions and XML', () => {
  test('discovers services from nested MediaRenderer deviceList as sent by real Sonos speakers', () => {
    const speaker = parseDevice(
      deviceXml('http://192.168.1.50:1400'),
      'http://192.168.1.50:1400/xml/device_description.xml',
    );
    expect(speaker.name).toBe('Studio · test speaker');
    expect(speaker.id).toBe('RINCON_TEST00000001400');
    expect(speaker.services.topology).toBe('http://192.168.1.50:1400/topology/Control');
    expect(speaker.services.transport).toBe('http://192.168.1.50:1400/transport/Control');
    expect(speaker.services.rendering).toBe('http://192.168.1.50:1400/rendering/Control');
  });

  test('extracts visible peer locations from ZoneGroupTopology and ignores invisible or external ones', () => {
    const xml = `<ZoneGroupState><ZoneGroups>
      <ZoneGroup Coordinator="a" ID="g1">
        <ZoneGroupMember UUID="a" Location="http://192.168.31.42:1400/xml/device_description.xml" ZoneName="Bedroom" />
        <ZoneGroupMember UUID="b" Location="http://192.168.31.43:1400/xml/device_description.xml" ZoneName="Bedroom Sub" Invisible="1" />
        <ZoneGroupMember UUID="c" Location="http://192.168.31.44:1400/xml/device_description.xml" ZoneName="Living Room" />
        <ZoneGroupMember UUID="bad" Location="http://8.8.8.8:1400/xml/device_description.xml" ZoneName="External" />
      </ZoneGroup>
    </ZoneGroups></ZoneGroupState>`;
    expect(topologyLocations(xml)).toEqual([
      'http://192.168.31.42:1400/xml/device_description.xml',
      'http://192.168.31.44:1400/xml/device_description.xml',
    ]);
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
    expect(clockSeconds('0:04:12.750')).toBe(252);
    expect(clockSeconds('NOT_IMPLEMENTED')).toBe(0);
    expect(clockSeconds('0:98:12')).toBe(0);
    expect(secondsClock(3661.9)).toBe('01:01:01');
    expect(escapeXml('a<&"')).toBe('a&lt;&amp;&quot;');
    expect(() => soapResult('<Envelope><Body /></Envelope>', 'Play')).toThrow('Unexpected');
  });

  test('builds DIDL metadata for local tracks and live phone audio streams safely', () => {
    const track = toPlayableTrack(
      {
        id: '42',
        title: 'Rain & Tea <FLAC>',
        artist: 'Night Owl',
        album: 'Late Hours',
        duration: 215.4,
        mimeType: 'audio/flac',
        ext: 'flac',
        size: 18_400_000,
      },
      'http://192.168.1.25:43210/s/abc123/',
    );
    expect(track.uri).toBe('http://192.168.1.25:43210/s/abc123/track/42.flac');
    expect(track.artwork).toBe('http://192.168.1.25:43210/s/abc123/art/42.jpg');

    const didl = trackDidl(track);
    const parsed = trackMetadata(didl, 'http://192.168.1.50:1400');
    expect(parsed).toEqual({
      title: 'Rain & Tea <FLAC>',
      artist: 'Night Owl',
      album: 'Late Hours',
      artwork: 'http://192.168.1.25:43210/s/abc123/art/42.jpg',
      duration: 215,
    });

    // Reject public non-LAN HTTP artwork URLs while keeping HTTPS and LAN HTTP.
    const publicArt = metadataXml().replace(
      '</item>',
      '<upnp:albumArtURI>http://8.8.8.8/art.jpg</upnp:albumArtURI></item>',
    );
    expect(trackMetadata(publicArt, 'http://192.168.1.50:1400').artwork).toBeNull();

    expect(localStreamUri('x-rincon-mp3radio://192.168.1.25:43210/s/abc/live.wav')).toBe(
      'x-rincon-mp3radio://192.168.1.25:43210/s/abc/live.wav',
    );
    expect(() => localStreamUri('http://8.8.8.8:8080/live.wav')).toThrow();
    expect(() => localStreamUri('x-rincon-mp3radio://8.8.8.8:8080/live.wav')).toThrow();

    expect(localTrackArtwork('http://192.168.1.25:43210/s/abc123/track/42.mp3')).toBe(
      'http://192.168.1.25:43210/s/abc123/art/42.jpg',
    );
    expect(localTrackArtwork('http://192.168.1.25:43210/s/abc123/live.wav')).toBeNull();
    expect(localTrackArtwork('http://8.8.8.8:43210/s/abc123/track/42.mp3')).toBeNull();

    const liveDidl = liveStreamDidl(
      'http://192.168.1.25:43210/s/abc/live.wav',
      'Phone Audio',
      'YouTube & Apps',
      'audio/wav',
      'http://192.168.1.25:43210/s/abc/live-art.jpg?v=1',
    );
    expect(trackMetadata(liveDidl, 'http://192.168.1.50:1400')).toMatchObject({
      title: 'Phone Audio',
      artist: 'YouTube & Apps',
      artwork: 'http://192.168.1.25:43210/s/abc/live-art.jpg?v=1',
    });
  });

  test('filters local music tracks across title, artist, and album', () => {
    const library = [
      {
        id: '1',
        title: 'Midnight Jazz',
        artist: 'Miles',
        album: 'Blue Notes',
        duration: 240,
        mimeType: 'audio/mpeg',
        ext: 'mp3',
        size: 5_000_000,
      },
      {
        id: '2',
        title: 'Morning Coffee',
        artist: 'Norah',
        album: 'Sunrise',
        duration: 195,
        mimeType: 'audio/flac',
        ext: 'flac',
        size: 20_000_000,
      },
    ];
    expect(filterLocalTracks(library, '')).toHaveLength(2);
    expect(filterLocalTracks(library, 'blue').map((t) => t.id)).toEqual(['1']);
    expect(filterLocalTracks(library, 'NORAH').map((t) => t.id)).toEqual(['2']);
    expect(filterLocalTracks(library, 'missing')).toHaveLength(0);
  });
});
