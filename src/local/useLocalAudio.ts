import { useCallback, useEffect, useState } from 'react';
import { AppState } from 'react-native';
import type { LocalAudioTrack, LocalMediaStatus } from '../../modules/sonos-network';
import { message } from '../player/useRemote';
import type { SonosClient } from '../sonos/client';
import type { PlayerSnapshot, Speaker } from '../sonos/types';
import { toPlayableTrack } from './library';
import {
  getArtworkPreviewBaseUrl,
  getLocalMediaStatus,
  playLocalAirPlay,
  scanLocalMusic,
  startAirPlayLiveCast,
  startLiveAudioCast,
  startLocalMediaServer,
  stopAirPlay,
  stopLiveAudioCast,
  stopLocalMediaService,
  supportsLiveAudioCast,
} from './media';

export type PhoneTransportMode = 'upnp' | 'airplay';

const IDLE_STATUS: LocalMediaStatus = {
  running: false,
  casting: false,
  airplayActive: false,
  transport: 'idle',
  airplayTrackTitle: '',
  mode: 'idle',
  baseUrl: '',
  streamUrl: '',
  listeners: 0,
  captureSupported: supportsLiveAudioCast(),
};

function speakerHost(speaker: Speaker): string {
  return new URL(speaker.origin).hostname;
}

export function useLocalAudio({
  speaker,
  snapshot,
  runAsync,
}: {
  speaker: Speaker | null;
  snapshot: PlayerSnapshot | null;
  runAsync: (operation: (client: SonosClient) => Promise<void>) => Promise<void>;
}) {
  const [status, setStatus] = useState<LocalMediaStatus>(IDLE_STATUS);
  const [transportMode, setTransportMode] = useState<PhoneTransportMode>('airplay');
  const [artworkBaseUrl, setArtworkBaseUrl] = useState('');
  const [tracks, setTracks] = useState<LocalAudioTrack[]>([]);
  const [scanned, setScanned] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const syncStatus = useCallback(async () => {
    try {
      setStatus(await getLocalMediaStatus());
    } catch {
      // Ignore transient bridge errors during lifecycle transitions.
    }
  }, []);

  useEffect(() => {
    void syncStatus();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void syncStatus();
    });
    return () => sub.remove();
  }, [syncStatus]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 2600);
    return () => clearTimeout(timer);
  }, [notice]);

  const loadLibrary = useCallback(async () => {
    setScanning(true);
    setError(null);
    try {
      const found = await scanLocalMusic();
      setTracks(found);
      setScanned(true);
      if (found.length > 0) {
        const previewBase = await getArtworkPreviewBaseUrl().catch(() => '');
        if (previewBase) setArtworkBaseUrl(previewBase);
      }
    } catch (err) {
      setError(message(err));
    } finally {
      setScanning(false);
    }
  }, []);

  const playTracks = useCallback(
    async (list: LocalAudioTrack[], startIndex = 0) => {
      if (!speaker) {
        setError('Connect a Sonos speaker first.');
        return false;
      }
      if (list.length === 0) return false;
      setBusy(true);
      setError(null);
      try {
        if (transportMode === 'airplay') {
          const host = speakerHost(speaker);
          const nextStatus = await playLocalAirPlay(host, list, startIndex, speaker.name);
          setStatus(nextStatus);
          setNotice(`AirPlay 2 · ${list[startIndex]?.title ?? 'local music'}`);
          return true;
        }
        const nextStatus = await startLocalMediaServer(speaker.name);
        setStatus(nextStatus);
        const playable = list.map((item) => toPlayableTrack(item, nextStatus.baseUrl));
        await runAsync((client) => client.playQueue(playable, startIndex));
        setNotice(`UPnP · ${list[startIndex]?.title ?? 'local music'}`);
        return true;
      } catch (err) {
        setError(message(err));
        return false;
      } finally {
        setBusy(false);
      }
    },
    [runAsync, speaker, transportMode],
  );

  const enqueueTrack = useCallback(
    async (track: LocalAudioTrack, playNext = false) => {
      if (!speaker) {
        setError('Connect a Sonos speaker first.');
        return false;
      }
      setBusy(true);
      setError(null);
      try {
        const nextStatus = await startLocalMediaServer(speaker.name);
        setStatus(nextStatus);
        const playable = toPlayableTrack(track, nextStatus.baseUrl);
        await runAsync((client) => client.enqueueTrack(playable, playNext));
        setNotice(playNext ? `Up next: ${track.title}` : `Added to queue: ${track.title}`);
        return true;
      } catch (err) {
        setError(message(err));
        return false;
      } finally {
        setBusy(false);
      }
    },
    [runAsync, speaker],
  );

  const startCast = useCallback(async () => {
    if (!speaker) {
      setError('Connect a Sonos speaker first.');
      return false;
    }
    setBusy(true);
    setError(null);
    try {
      if (transportMode === 'airplay') {
        const host = speakerHost(speaker);
        const nextStatus = await startAirPlayLiveCast(host, speaker.name);
        setStatus(nextStatus);
        setNotice('Casting phone audio via AirPlay 2');
        return true;
      }
      const nextStatus = await startLiveAudioCast(speaker.name);
      setStatus(nextStatus);
      if (!nextStatus.streamUrl) {
        throw new Error('Could not start the local live audio stream.');
      }
      await runAsync((client) =>
        client.playLiveStream(nextStatus.streamUrl, 'Phone Audio', 'YouTube & Apps'),
      );
      setNotice('Casting phone audio via UPnP');
      return true;
    } catch (err) {
      const text = message(err);
      await stopLiveAudioCast().catch(() => undefined);
      await syncStatus();
      if (!/cancel/i.test(text)) {
        setError(text);
      }
      return false;
    } finally {
      setBusy(false);
    }
  }, [runAsync, speaker, syncStatus, transportMode]);

  const stopCast = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const currentStream = status.streamUrl;
      const nextStatus = await stopLiveAudioCast();
      setStatus(nextStatus);
      if (speaker && currentStream && snapshot?.trackUri === currentStream) {
        await runAsync((client) => client.transport('Stop')).catch(() => undefined);
      }
      setNotice('Stopped phone audio cast');
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  }, [runAsync, snapshot?.trackUri, speaker, status.streamUrl]);

  const stopService = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const currentBase = status.baseUrl;
      if (status.airplayActive) {
        await stopAirPlay().catch(() => undefined);
      }
      await stopLocalMediaService();
      await syncStatus();
      if (speaker && currentBase && snapshot?.trackUri.startsWith(currentBase)) {
        await runAsync((client) => client.transport('Stop')).catch(() => undefined);
      }
      setNotice('Stopped phone audio streaming');
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  }, [runAsync, snapshot?.trackUri, speaker, status.airplayActive, status.baseUrl, syncStatus]);

  return {
    status,
    transportMode,
    setTransportMode,
    artworkBaseUrl,
    tracks,
    scanned,
    scanning,
    busy,
    error,
    notice,
    clearError: () => setError(null),
    loadLibrary,
    playTracks,
    enqueueTrack,
    startCast,
    stopCast,
    stopService,
  };
}
