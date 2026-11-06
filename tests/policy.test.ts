import { expect, test } from 'bun:test';
import { displayTime, retryDelay, shouldKeepAwake, supports } from '../src/player/policy';
import type { PlayerSnapshot } from '../src/sonos/types';

const snapshot: PlayerSnapshot = {
  state: 'PLAYING',
  title: '',
  artist: '',
  album: '',
  artwork: null,
  duration: 0,
  position: 0,
  volume: 28,
  muted: false,
  actions: ['Play', 'Pause'],
  updatedAt: 1000,
};

test('screen-awake policy requires enabled setting, foreground visibility, and fresh playback', () => {
  expect(shouldKeepAwake(true, true, snapshot, 1500)).toBe(true);
  expect(shouldKeepAwake(false, true, snapshot, 1500)).toBe(false);
  expect(shouldKeepAwake(true, false, snapshot, 1500)).toBe(false);
  expect(shouldKeepAwake(true, true, { ...snapshot, state: 'PAUSED_PLAYBACK' }, 1500)).toBe(false);
  expect(shouldKeepAwake(true, true, { ...snapshot, state: 'STOPPED' }, 1500)).toBe(false);
  expect(shouldKeepAwake(true, true, snapshot, 11000)).toBe(false);
  expect(shouldKeepAwake(true, true, null, 1500)).toBe(false);
});

test('transport capabilities disable unsupported live-stream actions', () => {
  expect(supports(snapshot, 'Pause')).toBe(true);
  expect(supports(snapshot, 'Seek')).toBe(false);
  expect(supports(null, 'Play')).toBe(false);
});

test('retry delays are bounded and display clocks are readable', () => {
  expect(retryDelay(0)).toBe(2000);
  expect(retryDelay(100)).toBe(15000);
  expect(displayTime(252)).toBe('4:12');
});
