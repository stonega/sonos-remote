import AsyncStorage from '@react-native-async-storage/async-storage';
import { useMutation, useQuery } from '@tanstack/react-query';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { useEffect, useMemo, useState } from 'react';
import { AppState } from 'react-native';
import { SonosClient } from '../sonos/client';
import { ensureNetworkPermission } from '../sonos/discovery';
import type { Speaker } from '../sonos/types';
import { deviceLocation } from '../sonos/xml';
import { POLL_INTERVAL, retryDelay, STALE_AFTER, shouldKeepAwake } from './policy';

const STORAGE_KEY = 'sonos-remote.settings.v1';
export type ThemePreference = 'system' | 'light' | 'dark';
type Settings = { location: string | null; keepAwake: boolean; theme: ThemePreference };
const defaults: Settings = { location: null, keepAwake: true, theme: 'system' };
let wakeSequence = 0;

export function useRemote() {
  const [settings, setSettings] = useState<Settings>(defaults);
  const [hydrated, setHydrated] = useState(false);
  const [speaker, setSpeaker] = useState<Speaker | null>(null);
  const [visible, setVisible] = useState(AppState.currentState === 'active');
  const [expiredSnapshot, setExpiredSnapshot] = useState<number | null>(null);
  const [setupError, setSetupError] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);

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
            theme: ['system', 'light', 'dark'].includes(saved.theme) ? saved.theme : 'system',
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

  useEffect(() => {
    if (!hydrated || !settings.location) return;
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

  const client = useMemo(() => (speaker ? new SonosClient(speaker) : null), [speaker]);
  const query = useQuery({
    queryKey: ['speaker', speaker?.location],
    queryFn: () => {
      if (!client) throw new Error('Choose a speaker first.');
      return client.snapshot();
    },
    enabled: Boolean(client) && visible,
    refetchInterval: (current) => (current.state.status === 'error' ? 8000 : POLL_INTERVAL),
    refetchIntervalInBackground: false,
    networkMode: 'always',
    retry: false,
  });
  const command = useMutation({
    mutationFn: (operation: (current: SonosClient) => Promise<void>) => {
      if (!client) throw new Error('Choose a speaker first.');
      return operation(client);
    },
    onSuccess: () => {
      void query.refetch();
    },
    networkMode: 'always',
  });

  const updatedAt = query.data?.updatedAt;
  useEffect(() => {
    if (updatedAt === undefined) return;
    const timer = setTimeout(
      () => setExpiredSnapshot(updatedAt),
      Math.max(0, updatedAt + STALE_AFTER - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [updatedAt]);

  const awake =
    shouldKeepAwake(settings.keepAwake, visible, query.data ?? null, Date.now()) &&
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
    setSpeaker(next);
    setSettings((current) => ({ ...current, location: next.location }));
    setSetupError(null);
    command.reset();
  }

  function forgetSpeaker() {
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
    updateSettings: (patch: Partial<Settings>) =>
      setSettings((current) => ({ ...current, ...patch })),
    snapshot: query.data ?? null,
    loading: Boolean(speaker) && query.isPending,
    connected: Boolean(query.data) && !query.isError,
    error: setupError || (query.error ? message(query.error) : null),
    commandError: command.error ? message(command.error) : null,
    commandPending: command.isPending,
    clearCommandError: command.reset,
    run: command.mutate,
    refresh: () => {
      void query.refetch();
    },
    awake,
  };
}

export function message(error: unknown): string {
  if (error instanceof Error && /network request failed|fetch failed/i.test(error.message)) {
    return 'Cannot reach Sonos. Check home Wi-Fi and the speaker connection.';
  }
  return error instanceof Error ? error.message : 'Could not connect to the speaker.';
}
