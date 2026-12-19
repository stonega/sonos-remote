import type { PlayerSnapshot } from '../sonos/types';

export const POLL_INTERVAL = 2000;
export const STALE_AFTER = 10000;

export function shouldKeepAwake(
  enabled: boolean,
  visible: boolean,
  snapshot: PlayerSnapshot | null,
  now: number,
): boolean {
  return (
    enabled && visible && snapshot?.state === 'PLAYING' && now - snapshot.updatedAt < STALE_AFTER
  );
}

export function retryDelay(failures: number): number {
  return Math.min(15000, POLL_INTERVAL * 2 ** Math.min(Math.max(failures, 0), 3));
}

export function supports(snapshot: PlayerSnapshot | null, action: string): boolean {
  if (!snapshot) return false;
  if (action === 'Seek') {
    return snapshot.actions.includes('Seek') || snapshot.actions.includes('X_DLNA_SeekTime');
  }
  return snapshot.actions.includes(action);
}

export function displayTime(seconds: number): string {
  const n = Math.max(0, Math.floor(seconds));
  return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`;
}
