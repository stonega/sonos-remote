import AsyncStorage from '@react-native-async-storage/async-storage';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import type { LocalAudioTrack, LocalMediaStatus, WebCastState } from '../../modules/sonos-network';
import { message } from '../player/useRemote';
import type { SonosClient } from '../sonos/client';
import type { PlayerSnapshot, Speaker } from '../sonos/types';
import { toPlayableTrack } from './library';
import {
  getArtworkPreviewBaseUrl,
  getLocalMediaStatus,
  getWebCastState,
  loadWebUrl,
  scanLocalMusic,
  setCastTarget,
  startLiveAudioCast,
  startLocalMediaServer,
  startWebAudioCast,
  stopLiveAudioCast,
  stopLocalMediaService,
  stopWebAudioCast,
  supportsLiveAudioCast,
  webControlTransport,
  webGoBack,
  webGoForward,
  webReload,
  webSeek,
} from './media';

const WEB_URL_STORAGE_KEY = 'sonos-remote.web-url.v1';

const IDLE_STATUS: LocalMediaStatus = {
  running: false,
  casting: false,
  webCasting: false,
  mode: 'idle',
  baseUrl: '',
  streamUrl: '',
  webStreamUrl: '',
  liveArtUrl: '',
  listeners: 0,
  captureSupported: supportsLiveAudioCast(),
};

const IDLE_WEB_STATE: WebCastState = {
  casting: false,
  url: 'https://m.youtube.com',
  title: '',
  artist: '',
  artwork: '',
  playing: false,
  position: 0,
  duration: 0,
  updatedAt: 0,
  canGoBack: false,
  canGoForward: false,
  hasAudio: false,
  listeners: 0,
};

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
  const [artworkBaseUrl, setArtworkBaseUrl] = useState('');
  const [tracks, setTracks] = useState<LocalAudioTrack[]>([]);
  const [scanned, setScanned] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [webState, setWebState] = useState<WebCastState>(IDLE_WEB_STATE);
  const [webInitialUrl, setWebInitialUrl] = useState('https://m.youtube.com');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const lastWebRebindAtRef = useRef(0);

  const syncWebState = useCallback(async () => {
    try {
      setWebState(await getWebCastState());
    } catch {
      // Ignore transient bridge errors while app transitions state.
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    AsyncStorage.getItem(WEB_URL_STORAGE_KEY)
      .then((savedUrl) => {
        if (!cancelled && savedUrl && /^https?:\/\//i.test(savedUrl)) {
          setWebInitialUrl(savedUrl);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const liveCastMeta = useMemo(() => {
    if (!status.webCasting) return null;
    return {
      title: webState.title || 'YouTube · Web Audio',
      artist: webState.artist || 'Web audio · Phone muted',
      artwork: webState.artwork || null,
    };
  }, [status.webCasting, webState.artist, webState.artwork, webState.title]);

  const syncStatus = useCallback(async () => {
    try {
      setStatus(await getLocalMediaStatus());
    } catch {
      // Ignore transient bridge errors during lifecycle transitions.
    }
  }, []);

  useEffect(() => {
    void syncStatus();
    void syncWebState();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void syncStatus();
        void syncWebState();
      }
    });
    return () => {
      sub.remove();
    };
  }, [syncStatus, syncWebState]);

  useEffect(() => {
    if (!status.casting) return;
    let active = AppState.currentState === 'active';
    const interval = setInterval(() => {
      if (!active) return;
      void syncStatus();
    }, 3000);
    const sub = AppState.addEventListener('change', (state) => {
      active = state === 'active';
      if (active) {
        void syncStatus();
      }
    });
    return () => {
      clearInterval(interval);
      sub.remove();
    };
  }, [status.casting, syncStatus]);

  useEffect(() => {
    if (!status.webCasting) return;
    let active = AppState.currentState === 'active';
    const interval = setInterval(() => {
      if (!active) return;
      void syncWebState();
    }, 1500);
    const sub = AppState.addEventListener('change', (state) => {
      active = state === 'active';
      if (active) {
        void syncWebState();
      }
    });
    return () => {
      clearInterval(interval);
      sub.remove();
    };
  }, [status.webCasting, syncWebState]);

  useEffect(() => {
    if (!status.webCasting || !speaker || !status.webStreamUrl || busy) return;
    if (!(webState.hasAudio || webState.playing) || webState.listeners > 0) return;
    const now = Date.now();
    if (now - lastWebRebindAtRef.current < 4500) return;
    lastWebRebindAtRef.current = now;
    const artwork =
      status.liveArtUrl || (webState.artwork.startsWith('https://') ? webState.artwork : null);
    void runAsync((client) =>
      client.playLiveStream(
        status.webStreamUrl,
        webState.title || 'YouTube',
        webState.artist || 'Web audio',
        artwork,
      ),
    ).catch(() => undefined);
  }, [
    busy,
    runAsync,
    speaker,
    status.liveArtUrl,
    status.webCasting,
    status.webStreamUrl,
    webState.artist,
    webState.artwork,
    webState.hasAudio,
    webState.listeners,
    webState.playing,
    webState.title,
  ]);

  useEffect(() => {
    if (webState.url && /^https?:\/\//i.test(webState.url)) {
      void AsyncStorage.setItem(WEB_URL_STORAGE_KEY, webState.url).catch(() => undefined);
    }
  }, [webState.url]);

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
        const nextStatus = await startLocalMediaServer(speaker.name);
        setStatus(nextStatus);
        setWebState((prev) => ({ ...prev, casting: false, playing: false }));
        const playable = list.map((item) => toPlayableTrack(item, nextStatus.baseUrl));
        await runAsync((client) => client.playQueue(playable, startIndex));
        setNotice(`Playing ${list[startIndex]?.title ?? 'local music'}`);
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
      const nextStatus = await startLiveAudioCast(speaker.name);
      setStatus(nextStatus);
      setWebState((prev) => ({ ...prev, casting: false, playing: false }));
      if (!nextStatus.streamUrl) {
        throw new Error('Could not start the local live audio stream.');
      }
      await runAsync(async (client) => {
        await client.playLiveStream(nextStatus.streamUrl, 'Phone Audio', 'YouTube & Apps');
        await setCastTarget({
          transportUrl: client.controlEndpoints().transportUrl,
          title: 'Phone Audio',
          artist: 'YouTube & Apps',
          artworkUrl: null,
        });
      });
      setNotice('Casting phone audio to Sonos · Phone muted');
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
  }, [runAsync, speaker, syncStatus]);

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

  const startWebCast = useCallback(async () => {
    if (!speaker) {
      setError('Connect a Sonos speaker first.');
      return false;
    }
    setBusy(true);
    setError(null);
    try {
      const latestWeb = await getWebCastState().catch(() => webState);
      setWebState(latestWeb);
      const nextStatus = await startWebAudioCast(speaker.name);
      setStatus(nextStatus);
      if (!nextStatus.webStreamUrl) {
        throw new Error('Could not start the built-in web audio stream.');
      }
      // Prefer phone-hosted LAN artwork so Sonos never needs direct access to YouTube/external hosts.
      const artwork =
        nextStatus.liveArtUrl ||
        (latestWeb.artwork.startsWith('https://') ? latestWeb.artwork : null);
      lastWebRebindAtRef.current = Date.now();
      await runAsync(async (client) => {
        await client.playLiveStream(
          nextStatus.webStreamUrl,
          latestWeb.title || 'YouTube',
          latestWeb.artist || 'Web audio',
          artwork,
        );
        await setCastTarget({
          transportUrl: client.controlEndpoints().transportUrl,
          title: latestWeb.title || 'YouTube',
          artist: latestWeb.artist || 'Web audio',
          artworkUrl: artwork,
        });
      });
      setWebState((prev) => ({ ...prev, casting: true }));
      setNotice('Web audio on Sonos · Phone muted');
      return true;
    } catch (err) {
      await stopWebAudioCast().catch(() => undefined);
      await syncStatus();
      setError(message(err));
      return false;
    } finally {
      setBusy(false);
    }
  }, [runAsync, speaker, syncStatus, webState]);

  const stopWebCast = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const currentWebStream = status.webStreamUrl;
      const nextStatus = await stopWebAudioCast();
      setStatus(nextStatus);
      setWebState((prev) => ({ ...prev, casting: false, playing: false }));
      if (speaker && currentWebStream && snapshot?.trackUri === currentWebStream) {
        await runAsync((client) => client.transport('Stop')).catch(() => undefined);
      }
      setNotice('Stopped web audio cast');
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  }, [runAsync, snapshot?.trackUri, speaker, status.webStreamUrl]);

  const navigateWeb = useCallback(async (url: string) => {
    try {
      setWebState(await loadWebUrl(url));
    } catch (err) {
      setError(message(err));
    }
  }, []);

  const goBackWeb = useCallback(async () => {
    try {
      setWebState(await webGoBack());
    } catch {
      // Ignore navigation errors.
    }
  }, []);

  const goForwardWeb = useCallback(async () => {
    try {
      setWebState(await webGoForward());
    } catch {
      // Ignore navigation errors.
    }
  }, []);

  const reloadWeb = useCallback(async () => {
    try {
      setWebState(await webReload());
    } catch {
      // Ignore navigation errors.
    }
  }, []);

  const webTransport = useCallback(async (action: 'Play' | 'Pause' | 'Next' | 'Previous') => {
    const now = Date.now();
    setWebState((prev) => ({
      ...prev,
      playing: action === 'Play' ? true : action === 'Pause' ? false : prev.playing,
      position: action === 'Next' || action === 'Previous' ? 0 : prev.position,
      updatedAt: now,
    }));
    try {
      setWebState(await webControlTransport(action));
    } catch {
      // Ignore transient bridge errors.
    }
  }, []);

  const webSeekTo = useCallback(async (seconds: number) => {
    const target = Math.max(0, seconds);
    setWebState((prev) => ({ ...prev, position: target, updatedAt: Date.now() }));
    try {
      setWebState(await webSeek(target));
    } catch {
      // Ignore transient bridge errors.
    }
  }, []);

  const stopService = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const currentBase = status.baseUrl;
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
  }, [runAsync, snapshot?.trackUri, speaker, status.baseUrl, syncStatus]);

  return {
    status,
    artworkBaseUrl,
    tracks,
    scanned,
    scanning,
    webState,
    webInitialUrl,
    liveCastMeta,
    busy,
    error,
    notice,
    clearError: () => setError(null),
    loadLibrary,
    syncWebState,
    playTracks,
    enqueueTrack,
    startCast,
    stopCast,
    startWebCast,
    stopWebCast,
    navigateWeb,
    goBackWeb,
    goForwardWeb,
    reloadWeb,
    webTransport,
    webSeekTo,
    stopService,
  };
}
