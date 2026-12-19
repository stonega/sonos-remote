import { describe, expect, test } from 'bun:test';
import { resolveDiscoveredSpeakers } from '../src/sonos/resolve';
import type { Speaker } from '../src/sonos/types';

function makeSpeaker(id: string, name: string, host: string, withTopology = true): Speaker {
  const origin = `http://${host}:1400`;
  return {
    id,
    name,
    model: 'Sonos One',
    origin,
    location: `${origin}/xml/device_description.xml`,
    services: {
      transport: `${origin}/MediaRenderer/AVTransport/Control`,
      rendering: `${origin}/MediaRenderer/RenderingControl/Control`,
      ...(withTopology ? { topology: `${origin}/ZoneGroupTopology/Control` } : {}),
    },
  };
}

describe('speaker discovery resolution', () => {
  test('returns empty list when no locations were found', async () => {
    expect(await resolveDiscoveredSpeakers([])).toEqual([]);
  });

  test('expands household peers from topology, deduplicates, and sorts by room name', async () => {
    const bedroom = makeSpeaker('RINCON_1', 'Bedroom', '192.168.31.42');
    const living = makeSpeaker('RINCON_2', 'Living Room', '192.168.31.43');
    const byLocation = new Map([
      [bedroom.location, bedroom],
      [living.location, living],
    ]);

    const speakers = await resolveDiscoveredSpeakers(
      [bedroom.location, bedroom.location],
      async (location) => {
        const match = byLocation.get(location);
        if (!match) throw new Error('Not found');
        return match;
      },
      async () => [bedroom.location, living.location],
    );

    expect(speakers.map((s) => s.name)).toEqual(['Bedroom', 'Living Room']);
  });

  test('keeps working speakers if another discovered location fails', async () => {
    const bedroom = makeSpeaker('RINCON_1', 'Bedroom', '192.168.31.42', false);
    const speakers = await resolveDiscoveredSpeakers(
      ['http://192.168.31.99:1400/xml/device_description.xml', bedroom.location],
      async (location) => {
        if (location === bedroom.location) return bedroom;
        throw new Error('This address did not respond as a Sonos speaker.');
      },
    );
    expect(speakers).toEqual([bedroom]);
  });

  test('surfaces the underlying error when locations were found but none could connect', async () => {
    await expect(
      resolveDiscoveredSpeakers(
        ['http://192.168.31.42:1400/xml/device_description.xml'],
        async () => {
          throw new Error('Speaker returned HTTP 403. Check Sonos Connection Security settings.');
        },
      ),
    ).rejects.toThrow('HTTP 403');
  });
});
