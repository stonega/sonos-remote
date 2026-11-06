import { afterEach, describe, expect, test } from 'bun:test';
import { createMockSpeaker } from '../examples/mock-speaker-lib';
import { SonosClient } from '../src/sonos/client';

const mocks: ReturnType<typeof createMockSpeaker>[] = [];
const mockSpeaker = (id?: string) => {
  const mock = createMockSpeaker(0, id);
  mocks.push(mock);
  return mock;
};
afterEach(() => {
  for (const mock of mocks.splice(0)) mock.stop();
});

describe('real HTTP/SOAP client against a mock Sonos', () => {
  test('connects, reads playback and sends playback, seek, volume and mute commands', async () => {
    const mock = mockSpeaker();
    const client = new SonosClient(await SonosClient.connect(mock.location));
    expect(await client.snapshot()).toMatchObject({
      state: 'PAUSED_PLAYBACK',
      title: 'Slow mornings',
      volume: 28,
      muted: false,
      duration: 252,
      position: 32,
    });
    await client.transport('Play');
    expect((await client.snapshot()).state).toBe('PLAYING');
    await client.setVolume(132.7);
    await client.setMute(true);
    await client.seek(71.2);
    expect(await client.snapshot()).toMatchObject({ volume: 100, muted: true, position: 71 });
    await client.transport('Pause');
    await client.transport('Next');
    expect(await client.snapshot()).toMatchObject({
      state: 'PAUSED_PLAYBACK',
      title: 'A new afternoon',
    });
  });

  test('sees changes from other controllers and recovers after disconnection', async () => {
    const mock = mockSpeaker();
    const client = new SonosClient(await SonosClient.connect(mock.location));
    await client.snapshot();
    mock.state.playing = true;
    mock.state.volume = 17;
    expect(await client.snapshot()).toMatchObject({ state: 'PLAYING', volume: 17 });
    mock.state.unavailable = true;
    await expect(client.snapshot()).rejects.toThrow('503');
    mock.state.unavailable = false;
    expect((await client.snapshot()).state).toBe('PLAYING');
  });

  test('surfaces SOAP faults and keeps command queue usable after failure', async () => {
    const mock = mockSpeaker();
    const client = new SonosClient(await SonosClient.connect(mock.location));
    mock.state.faultAction = 'Play';
    await expect(client.transport('Play')).rejects.toThrow('701');
    mock.state.faultAction = null;
    await Promise.all([client.setVolume(31), client.setVolume(42), client.setMute(true)]);
    expect(
      mock.requests.filter((item) => item.action.startsWith('Set')).map((item) => item.action),
    ).toEqual(['SetVolume', 'SetVolume', 'SetMute']);
    expect(mock.state.volume).toBe(42);
  });

  test('sends transport to coordinator and volume to the selected player', async () => {
    const selected = mockSpeaker('RINCON_SELECTED');
    const coordinator = mockSpeaker('RINCON_COORDINATOR');
    selected.config.coordinator = { id: 'RINCON_COORDINATOR', location: coordinator.location };
    const client = new SonosClient(await SonosClient.connect(selected.location));
    await client.transport('Play');
    await client.setVolume(35);
    expect(coordinator.state.playing).toBe(true);
    expect(selected.state.playing).toBe(false);
    expect(selected.state.volume).toBe(35);
    expect(coordinator.state.volume).toBe(28);
  });
});
