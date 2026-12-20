import AsyncStorage from '@react-native-async-storage/async-storage';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { SonosNetwork } from '../../modules/sonos-network';
import { ensureNotificationPermission } from '../local/media';
import { SonosClient } from '../sonos/client';
import { ensureNetworkPermission } from '../sonos/discovery';
import type { PlayerSnapshot, Speaker, TransportCommand } from '../sonos/types';
import { deviceLocation } from '../sonos/xml';
import { POLL_INTERVAL, retryDelay, STALE_AFTER, shouldKeepAwake } from './policy';

const STORAGE_KEY = 'sonos-remote.settings.v1';
export type ThemePreference = 'system' | 'light' | 'dark';
type Settings = {
  location: string | null;
  keepAwake: boolean;
  mediaNotification: boolean;
  theme: ThemePreference;
};
const defaults: Settings = {
  location: null,
  keepAwake: true,
  mediaNotification: true,
  theme: 'light',
};
let wakeSequence = 0;

export function useRemote() {
  const [settings, setSettings] = useState<Settings>(defaults);
  const [hydrated, setHydrated] = useState(false);
  const [speaker, setSpeaker] = useState<Speaker | null>(null);
  const [visible, setVisible] = useState(AppState.currentState === 'active');
  const [expiredSnapshot, setExpiredSnapshot] = useState<number | null>(null);
  const [setupError, setSetupError] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [liveOverlay, setLiveOverlay] = useState<{
    title?: string;
    artist?: string;
    artwork?: string | null;
    playbackState?: string;
    duration?: number;
    position?: number;
    updatedAt?: number;
    actions?: string[];
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    AsyncStorage.getItem(STORAGE_KEY)
      .then((value) => {
        if (cancelled) return;
        try {
          const saved = value ? JSON.parse(value) : {};
          setSettings({
            location: typeof saved.location === 'string' ? saved.location : null,
            keepAwake: typeof saved.keepAwake === 'boolean' ? saved.keepAwake : true,
            mediaNotification:
              typeof saved.mediaNotification === 'boolean' ? saved.mediaNotification : true,
            theme: ['system', 'light', 'dark'].includes(saved.theme) ? saved.theme : 'light',
          });
        } catch {
          setSettings(defaults);
        }
        setHydrated(true);
      })
      .catch(() => {
        if (!cancelled) setHydrated(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (hydrated)
      AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(settings)).catch(() =>
        setSetupError('Settings could not be saved on this phone.'),
      );
  }, [settings, hydrated]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) =>
      setVisible(state === 'active'),
    );
    return () => {
      subscription.remove();
    };
  }, []);

  const speakerLocationRef = useRef<string | null>(null);
  speakerLocationRef.current = speaker?.location ?? null;

  useEffect(() => {
    if (!hydrated || !settings.location) return;
    if (speakerLocationRef.current === settings.location) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    let failures = 0;
    const reconnect = async () => {
      try {
        await ensureNetworkPermission(false);
        const connected = await SonosClient.connect(settings.location as string);
        if (!cancelled) {
          setSpeaker(connected);
          setSetupError(null);
        }
      } catch (error) {
        if (!cancelled) {
          setSetupError(message(error));
          failures++;
          timer = setTimeout(reconnect, retryDelay(failures));
        }
      }
    };
    if (visible) void reconnect();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [hydrated, settings.location, visible]);

  const queryClient = useQueryClient();
  const client = useMemo(() => (speaker ? new SonosClient(speaker) : null), [speaker]);
  const speakerKey = useMemo(() => ['speaker', speaker?.location] as const, [speaker?.location]);
  const mutationEpoch = useRef(0);
  const volumeInFlight = useRef(false);
  const pendingVolume = useRef<number | null>(null);
  const [volumeError, setVolumeError] = useState<string | null>(null);
  const [confirmedSnapshot, setConfirmedSnapshot] = useState<PlayerSnapshot | null>(null);

  const query = useQuery({
    queryKey: speakerKey,
    queryFn: async () => {
      if (!client) throw new Error('Choose a speaker first.');
      const startedAtEpoch = mutationEpoch.current;
      const fresh = await client.snapshot();
      setConfirmedSnapshot(fresh);
      // If an interactive command ran while this poll was in flight, keep the newer optimistic fields
      // until the next clean poll arrives so sliders and play/pause never bounce back.
      if (startedAtEpoch !== mutationEpoch.current) {
        const cached = queryClient.getQueryData<PlayerSnapshot>(speakerKey);
        if (cached) {
          return {
            ...fresh,
            state: cached.state,
            volume: cached.volume,
            muted: cached.muted,
            position: cached.position,
            updatedAt: cached.updatedAt,
          };
        }
      }
      return fresh;
    },
    enabled: Boolean(client) && visible,
    refetchInterval: (current) => (current.state.status === 'error' ? 3500 : POLL_INTERVAL),
    refetchIntervalInBackground: false,
    networkMode: 'always',
    retry: 2,
    retryDelay: (attempt) => (attempt === 0 ? 500 : 1200),
  });

  const patchSnapshot = useCallback(
    (updater: (prev: PlayerSnapshot) => PlayerSnapshot) => {
      mutationEpoch.current += 1;
      queryClient.setQueryData<PlayerSnapshot | undefined>(speakerKey, (prev) =>
        prev ? updater(prev) : prev,
      );
    },
    [queryClient, speakerKey],
  );

  const command = useMutation({
    mutationFn: (operation: (current: SonosClient) => Promise<void>) => {
      if (!client) throw new Error('Choose a speaker first.');
      return operation(client);
    },
    onSuccess: () => {
      setTimeout(() => {
        void query.refetch();
      }, 220);
    },
    onError: () => {
      void query.refetch();
    },
    networkMode: 'always',
  });

  const drainVolume = useCallback(async () => {
    if (volumeInFlight.current || !client) return;
    volumeInFlight.current = true;
    try {
      while (pendingVolume.current !== null) {
        const target = pendingVolume.current;
        pendingVolume.current = null;
        await client.setVolume(target);
      }
      setVolumeError(null);
    } catch (err) {
      setVolumeError(message(err));
      void query.refetch();
    } finally {
      volumeInFlight.current = false;
      if (pendingVolume.current !== null) {
        void drainVolume();
      }
    }
  }, [client, query]);

  const setVolume = useCallback(
    (value: number) => {
      if (!client) return;
      const clamped = Math.max(0, Math.min(100, Math.round(value)));
      patchSnapshot((prev) => ({ ...prev, volume: clamped, updatedAt: Date.now() }));
      pendingVolume.current = clamped;
      void drainVolume();
    },
    [client, drainVolume, patchSnapshot],
  );

  const setMute = useCallback(
    (muted: boolean) => {
      if (!client) return;
      patchSnapshot((prev) => ({ ...prev, muted, updatedAt: Date.now() }));
      void client
        .setMute(muted)
        .then(() => setVolumeError(null))
        .catch((err) => {
          setVolumeError(message(err));
          void query.refetch();
        });
    },
    [client, patchSnapshot, query],
  );

  const transport = useCallback(
    (action: TransportCommand) => {
      if (action === 'Play') {
        patchSnapshot((prev) => ({ ...prev, state: 'PLAYING', updatedAt: Date.now() }));
      } else if (action === 'Pause') {
        patchSnapshot((prev) => ({ ...prev, state: 'PAUSED_PLAYBACK', updatedAt: Date.now() }));
      } else if (action === 'Stop') {
        patchSnapshot((prev) => ({ ...prev, state: 'STOPPED', updatedAt: Date.now() }));
      } else if (action === 'Next' || action === 'Previous') {
        patchSnapshot((prev) => ({ ...prev, position: 0, updatedAt: Date.now() }));
      }
      command.mutate((current) => current.transport(action));
    },
    [command, patchSnapshot],
  );

  const seek = useCallback(
    (seconds: number) => {
      const clamped = Math.max(0, Math.floor(seconds));
      patchSnapshot((prev) => ({ ...prev, position: clamped, updatedAt: Date.now() }));
      command.mutate((current) => current.seek(clamped));
    },
    [command, patchSnapshot],
  );

  const updatedAt = confirmedSnapshot?.updatedAt;
  useEffect(() => {
    if (updatedAt === undefined) return;
    const timer = setTimeout(
      () => setExpiredSnapshot(updatedAt),
      Math.max(0, updatedAt + STALE_AFTER - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [updatedAt]);

  const awake =
    shouldKeepAwake(settings.keepAwake, visible, confirmedSnapshot, Date.now()) &&
    expiredSnapshot !== updatedAt &&
    !query.isError;
  useEffect(() => {
    if (awake) {
      const tag = `sonos-playback-${++wakeSequence}`;
      const release = () => {
        void deactivateKeepAwake(tag).catch(() => undefined);
      };
      let disposed = false;
      void activateKeepAwakeAsync(tag)
        .then(() => {
          if (disposed) release();
        })
        .catch(() => undefined);
      return () => {
        disposed = true;
        release();
      };
    }
  }, [awake]);

  const activeSnapshot = query.data ?? null;
  useEffect(() => {
    if (!SonosNetwork) return;
    if (!settings.mediaNotification || !speaker || !client || !activeSnapshot) {
      if (!settings.mediaNotification || !speaker) {
        void SonosNetwork.clearMediaNotification().catch(() => undefined);
      }
      return;
    }
    const endpoints = client.controlEndpoints();
    void SonosNetwork.updateMediaNotification({
      title: liveOverlay?.title || activeSnapshot.title,
      artist: liveOverlay?.artist || activeSnapshot.artist,
      album: activeSnapshot.album,
      speakerName: speaker.name,
      artworkUrl: liveOverlay?.artwork || activeSnapshot.artwork,
      playbackState: liveOverlay?.playbackState || activeSnapshot.state,
      duration: liveOverlay?.duration ?? activeSnapshot.duration,
      position: liveOverlay?.position ?? activeSnapshot.position,
      updatedAt: liveOverlay?.updatedAt ?? activeSnapshot.updatedAt,
      volume: activeSnapshot.volume,
      muted: activeSnapshot.muted,
      actions: liveOverlay?.actions ?? activeSnapshot.actions,
      ...endpoints,
      allowStartService: visible,
    }).catch(() => undefined);
  }, [settings.mediaNotification, speaker, client, activeSnapshot, liveOverlay, visible]);

  async function connectAddress(address: string) {
    setConnecting(true);
    setSetupError(null);
    try {
      await ensureNetworkPermission();
      const next = await SonosClient.connect(deviceLocation(address));
      selectSpeaker(next);
      return true;
    } catch (error) {
      setSetupError(message(error));
      return false;
    } finally {
      setConnecting(false);
    }
  }

  function selectSpeaker(next: Speaker) {
    pendingVolume.current = null;
    setConfirmedSnapshot(null);
    setVolumeError(null);
    setSpeaker(next);
    setSettings((current) => ({ ...current, location: next.location }));
    setSetupError(null);
    command.reset();
  }

  function forgetSpeaker() {
    pendingVolume.current = null;
    setConfirmedSnapshot(null);
    setVolumeError(null);
    setSpeaker(null);
    setSettings((current) => ({ ...current, location: null }));
    setSetupError(null);
    command.reset();
  }

  return {
    speaker,
    settings,
    hydrated,
    connecting,
    connectAddress,
    selectSpeaker,
    forgetSpeaker,
    updateSettings: (patch: Partial<Settings>) => {
      if (patch.mediaNotification) {
        void ensureNotificationPermission();
      }
      setSettings((current) => ({ ...current, ...patch }));
    },
    snapshot: query.data ?? null,
    loading: Boolean(speaker) && query.isPending,
    reconnecting: Boolean(speaker && query.failureCount > 0 && !query.isError),
    connected: Boolean(query.data) && !query.isError,
    error: setupError || (query.error ? message(query.error) : null),
    commandError: volumeError || (command.error ? message(command.error) : null),
    commandPending: command.isPending,
    clearCommandError: () => {
      command.reset();
      setVolumeError(null);
    },
    run: command.mutate,
    runAsync: command.mutateAsync,
    transport,
    seek,
    setVolume,
    setMute,
    refresh: () => {
      void query.refetch();
    },
    setLiveOverlay,
    awake,
  };
}

export function message(error: unknown): string {
  if (error instanceof Error && /network request failed|fetch failed/i.test(error.message)) {
    return 'Cannot reach Sonos. Check home Wi-Fi and the speaker connection.';
  }
  return error instanceof Error ? error.message : 'Could not connect to the speaker.';
}
