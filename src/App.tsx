import '../global.css';
import Slider from '@react-native-community/slider';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StatusBar } from 'expo-status-bar';
import * as SystemUI from 'expo-system-ui';
import {
  Cast,
  ChevronDown,
  ChevronRight,
  Globe,
  Monitor,
  Music,
  Pause,
  Play,
  Settings2,
  SkipBack,
  SkipForward,
  Square,
  Volume1,
  Volume2,
  VolumeX,
} from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import {
  Pressable,
  ScrollView,
  Text,
  useColorScheme,
  useWindowDimensions,
  View,
} from 'react-native';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLocalAudio } from './local/useLocalAudio';
import { displayTime, supports } from './player/policy';
import { useRemote } from './player/useRemote';
import { Artwork } from './ui/Artwork';
import { Button, IconButton, Notice, Spinner } from './ui/Controls';
import { LibrarySheet } from './ui/LibrarySheet';
import { SettingsSheet } from './ui/SettingsSheet';
import { SetupSheet } from './ui/SetupSheet';
import { radius, themes } from './ui/theme';
import { WebCastSheet } from './ui/WebCastSheet';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: false, networkMode: 'always', refetchOnWindowFocus: false },
    mutations: { retry: false },
  },
});

export default function App() {
  return (
    <SafeAreaProvider>
      <QueryClientProvider client={queryClient}>
        <RemoteScreen />
      </QueryClientProvider>
    </SafeAreaProvider>
  );
}

function RemoteScreen() {
  const remote = useRemote();
  const systemTheme = useColorScheme();
  const palette =
    themes[
      remote.settings.theme === 'system'
        ? systemTheme === 'dark'
          ? 'dark'
          : 'light'
        : remote.settings.theme
    ];
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const [setupOpen, setSetupOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [webCastOpen, setWebCastOpen] = useState(false);
  const [volume, setVolume] = useState<number | null>(null);
  const [position, setPosition] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const slidingVolumeRef = useRef(false);
  const slidingPositionRef = useRef(false);
  const lastVolumeSentAt = useRef(0);
  const localAudio = useLocalAudio({
    speaker: remote.speaker,
    snapshot: remote.snapshot,
    runAsync: remote.runAsync,
  });
  const snapshot = remote.snapshot;
  const webCasting = localAudio.status.webCasting;
  const playing = webCasting ? localAudio.webState.playing : snapshot?.state === 'PLAYING';
  const centralAction = playing
    ? webCasting || supports(snapshot, 'Pause')
      ? 'Pause'
      : 'Stop'
    : 'Play';
  const disconnected = !remote.connected;
  const artSize = Math.round(Math.min(width - 64, Math.max(200, height * 0.34), 312));
  const displayedArtwork =
    (webCasting ? localAudio.liveCastMeta?.artwork : null) || snapshot?.artwork || null;
  const displayedTitle =
    (webCasting ? localAudio.liveCastMeta?.title : null) ||
    snapshot?.title ||
    (remote.loading ? 'Connecting…' : 'Not playing');
  const displayedArtist =
    (webCasting ? localAudio.liveCastMeta?.artist : null) ||
    snapshot?.artist ||
    (snapshot?.state === 'TRANSITIONING' ? 'Loading…' : remote.speaker?.model || 'Sonos speaker');

  useEffect(() => {
    if (webCasting) {
      remote.setLiveOverlay({
        title: localAudio.liveCastMeta?.title,
        artist: localAudio.liveCastMeta?.artist,
        artwork: localAudio.liveCastMeta?.artwork,
        playbackState: localAudio.webState.playing ? 'PLAYING' : 'PAUSED_PLAYBACK',
        duration: Math.round(localAudio.webState.duration),
        position: Math.round(localAudio.webState.position),
        updatedAt: localAudio.webState.updatedAt || Date.now(),
        actions: ['Play', 'Pause', 'Next', 'Previous', 'Seek'],
      });
    } else {
      remote.setLiveOverlay(null);
    }
  }, [
    localAudio.liveCastMeta,
    localAudio.webState.duration,
    localAudio.webState.playing,
    localAudio.webState.position,
    localAudio.webState.updatedAt,
    remote.setLiveOverlay,
    webCasting,
  ]);

  useEffect(() => {
    void SystemUI.setBackgroundColorAsync(palette.background).catch(() => undefined);
  }, [palette.background]);

  useEffect(() => {
    if (!playing || (!snapshot && !webCasting)) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [playing, snapshot, webCasting]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: A speaker change must discard drafts from the previous speaker.
  useEffect(() => {
    slidingVolumeRef.current = false;
    slidingPositionRef.current = false;
    setVolume(null);
    setPosition(null);
  }, [remote.speaker?.id]);

  const displayedDuration = webCasting
    ? Math.round(localAudio.webState.duration)
    : (snapshot?.duration ?? 0);
  const livePosition = (() => {
    if (webCasting) {
      const base = Math.round(localAudio.webState.position);
      if (!playing) return base;
      const elapsed = localAudio.webState.updatedAt
        ? Math.max(0, Math.floor((now - localAudio.webState.updatedAt) / 1000))
        : 0;
      const next = base + elapsed;
      return displayedDuration > 0 ? Math.min(displayedDuration, next) : next;
    }
    if (!snapshot) return 0;
    if (!playing) return snapshot.position;
    const elapsed = Math.max(0, Math.floor((now - snapshot.updatedAt) / 1000));
    const next = snapshot.position + elapsed;
    return snapshot.duration > 0 ? Math.min(snapshot.duration, next) : next;
  })();
  const displayedPosition = position ?? livePosition;
  const displayedVolume = Math.round(volume ?? snapshot?.volume ?? 0);
  const canSeek = webCasting
    ? displayedDuration > 0
    : supports(snapshot, 'Seek') && displayedDuration > 0;
  const canPrevious = webCasting || supports(snapshot, 'Previous');
  const canNext = webCasting || supports(snapshot, 'Next');
  const canCentral = webCasting || supports(snapshot, centralAction);

  return (
    <View style={{ flex: 1, backgroundColor: palette.background }}>
      <StatusBar style={palette.status} />
      <View
        className="flex-row items-center justify-between"
        style={{
          paddingTop: insets.top + 8,
          paddingBottom: 14,
          paddingHorizontal: 22,
          backgroundColor: palette.background,
          borderBottomWidth: 1,
          borderBottomColor: palette.border,
        }}
      >
        {remote.speaker ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Choose speaker"
            onPress={() => setSetupOpen(true)}
            style={({ pressed }) => ({
              flex: 1,
              marginRight: 12,
              opacity: pressed ? 0.65 : 1,
            })}
          >
            <View className="flex-row items-center gap-1.5">
              <Text
                numberOfLines={1}
                style={{
                  color: palette.text,
                  fontSize: 18,
                  fontWeight: '600',
                  letterSpacing: -0.3,
                  flexShrink: 1,
                }}
              >
                {remote.speaker.name}
              </Text>
              <ChevronDown size={16} strokeWidth={1.8} color={palette.muted} />
            </View>
            <View className="flex-row items-center gap-1.5" style={{ marginTop: 2 }}>
              <View
                style={{
                  width: 6,
                  height: 6,
                  borderRadius: 3,
                  backgroundColor: remote.connected ? palette.statusOk : palette.subtle,
                }}
              />
              <Text style={{ color: palette.muted, fontSize: 12 }}>
                {remote.connected ? 'Connected' : 'Connecting'}
              </Text>
            </View>
          </Pressable>
        ) : (
          <Text
            style={{
              color: palette.text,
              fontSize: 12,
              fontWeight: '600',
              letterSpacing: 2,
            }}
          >
            SONOS REMOTE
          </Text>
        )}
        <IconButton
          icon={Settings2}
          label="Open settings"
          onPress={() => setSettingsOpen(true)}
          palette={palette}
          bordered
          size={38}
          iconSize={18}
        />
      </View>
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{
          flexGrow: 1,
          paddingBottom: insets.bottom + 20,
          paddingHorizontal: 22,
        }}
      >
        {!remote.hydrated ? (
          <View
            style={{
              flex: 1,
              paddingVertical: 100,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Spinner color={palette.accentStrong} size={24} label="Loading settings" />
          </View>
        ) : remote.speaker ? (
          <>
            <View style={{ alignItems: 'center', paddingTop: 26, paddingBottom: 22 }}>
              <Artwork uri={displayedArtwork} palette={palette} size={artSize} />

              <View style={{ width: '100%', alignItems: 'center', marginTop: 22 }}>
                <Text
                  numberOfLines={2}
                  style={{
                    color: palette.text,
                    fontSize: 21,
                    fontWeight: '600',
                    letterSpacing: -0.4,
                    lineHeight: 27,
                    textAlign: 'center',
                  }}
                >
                  {displayedTitle}
                </Text>
                <Text
                  numberOfLines={1}
                  style={{
                    color: palette.muted,
                    fontSize: 14,
                    marginTop: 5,
                    textAlign: 'center',
                  }}
                >
                  {displayedArtist}
                </Text>
              </View>

              <View style={{ width: '100%', marginTop: 18 }}>
                <Slider
                  accessibilityLabel="Track progress"
                  accessibilityValue={{
                    min: 0,
                    max: Math.max(1, displayedDuration),
                    now: displayedPosition,
                  }}
                  style={{ width: '100%', height: 28 }}
                  minimumValue={0}
                  maximumValue={Math.max(1, displayedDuration)}
                  value={displayedDuration ? Math.min(displayedDuration, displayedPosition) : 0}
                  disabled={disconnected || !canSeek}
                  minimumTrackTintColor={palette.accentStrong}
                  maximumTrackTintColor={palette.border}
                  thumbTintColor={palette.accentStrong}
                  onSlidingStart={(value) => {
                    slidingPositionRef.current = true;
                    setPosition(value);
                  }}
                  onValueChange={(value) => {
                    if (slidingPositionRef.current) setPosition(value);
                  }}
                  onSlidingComplete={(value) => {
                    slidingPositionRef.current = false;
                    setPosition(null);
                    if (webCasting) {
                      void localAudio.webSeekTo(value);
                    } else {
                      remote.seek(value);
                    }
                  }}
                />
                <View
                  className="flex-row items-center justify-between"
                  style={{ paddingHorizontal: 4 }}
                >
                  <Text
                    style={{ color: palette.subtle, fontSize: 11, fontVariant: ['tabular-nums'] }}
                  >
                    {displayedDuration || displayedPosition > 0
                      ? displayTime(displayedPosition)
                      : '—:—'}
                  </Text>
                  <Text
                    style={{
                      color: palette.subtle,
                      fontSize: 11,
                      letterSpacing: displayedDuration ? 0 : 1,
                      fontVariant: ['tabular-nums'],
                    }}
                  >
                    {displayedDuration
                      ? displayTime(displayedDuration)
                      : displayedTitle && displayedTitle !== 'Not playing'
                        ? 'LIVE'
                        : '—:—'}
                  </Text>
                </View>
              </View>

              <View
                className="flex-row items-center justify-center"
                style={{ marginTop: 18, gap: 28 }}
              >
                <IconButton
                  icon={SkipBack}
                  label="Previous track"
                  disabled={disconnected || !canPrevious}
                  onPress={() => {
                    if (webCasting) void localAudio.webTransport('Previous');
                    else remote.transport('Previous');
                  }}
                  palette={palette}
                  size={46}
                  iconSize={22}
                />
                <IconButton
                  icon={playing ? (centralAction === 'Stop' ? Square : Pause) : Play}
                  label={centralAction}
                  disabled={disconnected || !canCentral}
                  onPress={() => {
                    if (webCasting) {
                      void localAudio.webTransport(playing ? 'Pause' : 'Play');
                    } else {
                      remote.transport(centralAction);
                    }
                  }}
                  palette={palette}
                  size={62}
                  iconSize={24}
                  filled
                />
                <IconButton
                  icon={SkipForward}
                  label="Next track"
                  disabled={disconnected || !canNext}
                  onPress={() => {
                    if (webCasting) void localAudio.webTransport('Next');
                    else remote.transport('Next');
                  }}
                  palette={palette}
                  size={46}
                  iconSize={22}
                />
              </View>
            </View>

            <View
              className="flex-row items-center gap-1"
              style={{
                backgroundColor: palette.subtleSurface,
                borderRadius: radius.md,
                borderWidth: 1,
                borderColor: palette.border,
                paddingHorizontal: 10,
                paddingVertical: 6,
              }}
            >
              <IconButton
                icon={snapshot?.muted ? VolumeX : Volume1}
                label={snapshot?.muted ? 'Unmute speaker' : 'Mute speaker'}
                disabled={disconnected}
                onPress={() => remote.setMute(!snapshot?.muted)}
                palette={palette}
                size={38}
                iconSize={18}
              />
              <Slider
                accessibilityLabel="Speaker volume"
                accessibilityValue={{
                  min: 0,
                  max: 100,
                  now: displayedVolume,
                }}
                style={{ flex: 1, height: 40 }}
                minimumValue={0}
                maximumValue={100}
                step={1}
                value={displayedVolume}
                disabled={disconnected}
                minimumTrackTintColor={palette.accentStrong}
                maximumTrackTintColor={palette.border}
                thumbTintColor={palette.accentStrong}
                onSlidingStart={(value) => {
                  slidingVolumeRef.current = true;
                  setVolume(Math.round(value));
                }}
                onValueChange={(value) => {
                  const rounded = Math.round(value);
                  if (!slidingVolumeRef.current) return;
                  setVolume(rounded);
                  const ts = Date.now();
                  if (ts - lastVolumeSentAt.current >= 90) {
                    lastVolumeSentAt.current = ts;
                    remote.setVolume(rounded);
                  }
                }}
                onSlidingComplete={(value) => {
                  const rounded = Math.round(value);
                  slidingVolumeRef.current = false;
                  setVolume(null);
                  lastVolumeSentAt.current = Date.now();
                  remote.setVolume(rounded);
                }}
              />
              <Volume2
                color={palette.muted}
                size={17}
                strokeWidth={1.7}
                style={{ marginRight: 8 }}
              />
            </View>

            <View
              style={{
                backgroundColor: palette.subtleSurface,
                borderRadius: radius.md,
                borderWidth: 1,
                borderColor: palette.border,
                padding: 14,
                marginTop: 12,
                gap: 10,
              }}
            >
              <View
                className="flex-row items-center justify-between"
                style={{ paddingHorizontal: 2 }}
              >
                <Text
                  style={{
                    color: palette.muted,
                    fontSize: 11,
                    fontWeight: '600',
                    letterSpacing: 1.2,
                  }}
                >
                  PHONE AUDIO
                </Text>
                {localAudio.status.webCasting || localAudio.status.casting ? (
                  <View className="flex-row items-center gap-1.5">
                    <View
                      style={{
                        width: 6,
                        height: 6,
                        borderRadius: 3,
                        backgroundColor: palette.statusOk,
                      }}
                    />
                    <Text style={{ color: palette.statusOk, fontSize: 11, fontWeight: '500' }}>
                      {localAudio.status.webCasting ? 'Web audio live' : 'Casting live'}
                    </Text>
                  </View>
                ) : localAudio.status.running ? (
                  <Text style={{ color: palette.muted, fontSize: 11 }}>Server active</Text>
                ) : null}
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Open built-in YouTube and web audio player"
                disabled={!remote.connected || localAudio.busy}
                onPress={() => setWebCastOpen(true)}
                style={({ pressed }) => ({
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  backgroundColor: localAudio.status.webCasting ? palette.accent : palette.surface,
                  borderWidth: 1,
                  borderColor: localAudio.status.webCasting ? palette.accent : palette.borderStrong,
                  borderRadius: radius.sm,
                  paddingVertical: 11,
                  paddingHorizontal: 13,
                  opacity: !remote.connected || localAudio.busy ? 0.4 : pressed ? 0.72 : 1,
                })}
              >
                <View className="flex-row items-center gap-2" style={{ flex: 1 }}>
                  <Globe
                    size={15}
                    strokeWidth={1.8}
                    color={localAudio.status.webCasting ? palette.accentFg : palette.text}
                  />
                  <Text
                    numberOfLines={1}
                    style={{
                      color: localAudio.status.webCasting ? palette.accentFg : palette.text,
                      fontSize: 13,
                      fontWeight: '600',
                      flexShrink: 1,
                    }}
                  >
                    {localAudio.status.webCasting
                      ? `YouTube / Web · Phone muted`
                      : 'YouTube / Web (mute phone)'}
                  </Text>
                </View>
                <ChevronRight
                  size={15}
                  strokeWidth={1.8}
                  color={localAudio.status.webCasting ? palette.accentFg : palette.muted}
                />
              </Pressable>
              <View className="flex-row items-center gap-2.5">
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Browse phone music"
                  disabled={!remote.connected || localAudio.busy}
                  onPress={() => setLibraryOpen(true)}
                  style={({ pressed }) => ({
                    flex: 1,
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 8,
                    backgroundColor: palette.surface,
                    borderWidth: 1,
                    borderColor: palette.borderStrong,
                    borderRadius: radius.sm,
                    paddingVertical: 11,
                    paddingHorizontal: 12,
                    opacity: !remote.connected || localAudio.busy ? 0.4 : pressed ? 0.72 : 1,
                  })}
                >
                  <Music size={15} strokeWidth={1.8} color={palette.text} />
                  <Text style={{ color: palette.text, fontSize: 13, fontWeight: '500' }}>
                    Local music
                  </Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={
                    localAudio.status.casting ? 'Stop casting phone audio' : 'Cast phone audio'
                  }
                  disabled={!remote.connected || localAudio.busy}
                  onPress={() => {
                    if (localAudio.status.casting) {
                      void localAudio.stopCast();
                    } else {
                      void localAudio.startCast();
                    }
                  }}
                  style={({ pressed }) => ({
                    flex: 1,
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 8,
                    backgroundColor: localAudio.status.casting ? palette.accent : palette.surface,
                    borderWidth: 1,
                    borderColor: localAudio.status.casting ? palette.accent : palette.borderStrong,
                    borderRadius: radius.sm,
                    paddingVertical: 11,
                    paddingHorizontal: 12,
                    opacity: !remote.connected || localAudio.busy ? 0.4 : pressed ? 0.72 : 1,
                  })}
                >
                  <Cast
                    size={15}
                    strokeWidth={1.8}
                    color={localAudio.status.casting ? palette.accentFg : palette.text}
                  />
                  <Text
                    style={{
                      color: localAudio.status.casting ? palette.accentFg : palette.text,
                      fontSize: 13,
                      fontWeight: '500',
                    }}
                  >
                    {localAudio.status.casting ? 'Stop cast' : 'Cast audio'}
                  </Text>
                </Pressable>
              </View>
              {localAudio.status.webCasting ? (
                <View
                  className="flex-row items-center justify-between"
                  style={{ paddingHorizontal: 2 }}
                >
                  <Text numberOfLines={1} style={{ color: palette.muted, fontSize: 12, flex: 1 }}>
                    {`Web audio on Sonos (phone muted)${localAudio.webState.title ? ` · ${localAudio.webState.title}` : ''}`}
                  </Text>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Stop web audio cast"
                    onPress={() => void localAudio.stopWebCast()}
                    style={{ paddingHorizontal: 6, paddingVertical: 2 }}
                  >
                    <Text style={{ color: palette.danger, fontSize: 12, fontWeight: '500' }}>
                      Stop
                    </Text>
                  </Pressable>
                </View>
              ) : localAudio.status.casting ? (
                <Text
                  style={{
                    color: palette.muted,
                    fontSize: 12,
                    lineHeight: 18,
                    paddingHorizontal: 2,
                  }}
                >
                  Casting all phone audio · Switch to YouTube, Bilibili, or any music app.
                </Text>
              ) : localAudio.status.running ? (
                <View
                  className="flex-row items-center justify-between"
                  style={{ paddingHorizontal: 2 }}
                >
                  <Text style={{ color: palette.muted, fontSize: 12, flex: 1 }}>
                    Local music server active in background
                  </Text>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Stop local music server"
                    onPress={() => void localAudio.stopService()}
                    style={{ paddingHorizontal: 6, paddingVertical: 2 }}
                  >
                    <Text style={{ color: palette.danger, fontSize: 12, fontWeight: '500' }}>
                      Stop
                    </Text>
                  </Pressable>
                </View>
              ) : null}
              {localAudio.notice ? (
                <Text
                  style={{
                    color: palette.text,
                    fontSize: 12,
                    fontWeight: '500',
                    paddingHorizontal: 2,
                  }}
                >
                  {localAudio.notice}
                </Text>
              ) : null}
              {localAudio.error ? (
                <View style={{ gap: 6 }}>
                  <Notice palette={palette}>{localAudio.error}</Notice>
                  <Pressable
                    accessibilityRole="button"
                    onPress={localAudio.clearError}
                    style={{ padding: 6 }}
                  >
                    <Text style={{ color: palette.muted, textAlign: 'center', fontSize: 12 }}>
                      Dismiss
                    </Text>
                  </Pressable>
                </View>
              ) : null}
            </View>

            {remote.error ? (
              <View style={{ marginTop: 12, gap: 8 }}>
                <Notice palette={palette}>{remote.error}</Notice>
                <Button
                  title="Retry connection"
                  onPress={remote.refresh}
                  secondary
                  palette={palette}
                />
              </View>
            ) : null}
            {remote.commandError ? (
              <View style={{ marginTop: 12 }}>
                <Notice palette={palette}>{remote.commandError}</Notice>
                <Pressable
                  accessibilityRole="button"
                  onPress={remote.clearCommandError}
                  style={{ padding: 10 }}
                >
                  <Text style={{ color: palette.muted, textAlign: 'center', fontSize: 13 }}>
                    Dismiss
                  </Text>
                </Pressable>
              </View>
            ) : null}

            <View
              className="flex-row items-center justify-center gap-1.5"
              style={{ marginTop: 20, paddingBottom: 4 }}
            >
              {remote.awake ? <Monitor size={12} strokeWidth={1.7} color={palette.subtle} /> : null}
              <Text style={{ color: palette.subtle, fontSize: 11 }}>
                {remote.awake
                  ? 'Screen stays awake during playback'
                  : remote.speaker.model || 'Sonos Remote'}
              </Text>
            </View>
          </>
        ) : (
          <View
            style={{ flex: 1, justifyContent: 'space-between', paddingTop: 28, paddingBottom: 8 }}
          >
            <View>
              <Text
                style={{
                  color: palette.muted,
                  fontSize: 11,
                  fontWeight: '600',
                  letterSpacing: 1.6,
                }}
              >
                LOCAL CONTROLLER
              </Text>
              <Text
                style={{
                  color: palette.text,
                  fontSize: 30,
                  fontWeight: '600',
                  letterSpacing: -0.8,
                  lineHeight: 36,
                  marginTop: 10,
                }}
              >
                Quiet control for{'\n'}your Sonos speaker.
              </Text>
            </View>

            <View style={{ alignItems: 'center', paddingVertical: 28 }}>
              <Artwork uri={null} palette={palette} size={Math.min(width - 96, 264)} />
            </View>

            <View>
              <View
                style={{
                  backgroundColor: palette.subtleSurface,
                  borderRadius: radius.md,
                  borderWidth: 1,
                  borderColor: palette.border,
                  padding: 20,
                }}
              >
                <Text style={{ color: palette.text, fontSize: 16, fontWeight: '600' }}>
                  Connect over home Wi-Fi
                </Text>
                <Text
                  style={{
                    color: palette.muted,
                    fontSize: 14,
                    lineHeight: 21,
                    marginTop: 6,
                    marginBottom: 18,
                  }}
                >
                  Discover your speaker on the local network or enter its IP address directly. No
                  account required.
                </Text>
                <Button
                  title="Connect my Sonos"
                  palette={palette}
                  onPress={() => setSetupOpen(true)}
                />
              </View>
              {remote.error ? (
                <View style={{ marginTop: 12 }}>
                  <Notice palette={palette}>{remote.error}</Notice>
                </View>
              ) : null}
              <Text
                style={{
                  color: palette.subtle,
                  fontSize: 11,
                  textAlign: 'center',
                  marginTop: 18,
                }}
              >
                Your last speaker is remembered automatically.
              </Text>
            </View>
          </View>
        )}
      </ScrollView>
      <SetupSheet
        visible={setupOpen}
        onClose={() => setSetupOpen(false)}
        palette={palette}
        currentSpeakerId={remote.speaker?.id ?? null}
        onSelect={remote.selectSpeaker}
        onConnect={remote.connectAddress}
        connecting={remote.connecting}
        connectionError={remote.error}
      />
      <LibrarySheet
        visible={libraryOpen}
        onClose={() => setLibraryOpen(false)}
        palette={palette}
        tracks={localAudio.tracks}
        scanned={localAudio.scanned}
        scanning={localAudio.scanning}
        busy={localAudio.busy}
        error={localAudio.error}
        notice={localAudio.notice}
        mediaStatus={localAudio.status}
        artworkBaseUrl={localAudio.artworkBaseUrl}
        onScan={localAudio.loadLibrary}
        onPlayTracks={localAudio.playTracks}
        onEnqueueTrack={localAudio.enqueueTrack}
        onStopService={localAudio.stopService}
      />
      <WebCastSheet
        visible={webCastOpen}
        onClose={() => setWebCastOpen(false)}
        palette={palette}
        initialUrl={localAudio.webInitialUrl}
        webState={localAudio.webState}
        casting={localAudio.status.webCasting}
        busy={localAudio.busy}
        connected={remote.connected}
        speakerName={remote.speaker?.name ?? 'Sonos'}
        volume={displayedVolume}
        muted={Boolean(snapshot?.muted)}
        error={localAudio.error}
        onClearError={localAudio.clearError}
        onStartCast={localAudio.startWebCast}
        onStopCast={localAudio.stopWebCast}
        onNavigate={localAudio.navigateWeb}
        onBack={localAudio.goBackWeb}
        onForward={localAudio.goForwardWeb}
        onReload={localAudio.reloadWeb}
        onSyncState={localAudio.syncWebState}
        onWebTransport={localAudio.webTransport}
        onWebSeek={localAudio.webSeekTo}
        onSetVolume={remote.setVolume}
        onToggleMute={() => remote.setMute(!snapshot?.muted)}
      />
      <SettingsSheet
        visible={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        palette={palette}
        keepAwake={remote.settings.keepAwake}
        mediaNotification={remote.settings.mediaNotification}
        theme={remote.settings.theme}
        onAwakeChange={(keepAwake) => remote.updateSettings({ keepAwake })}
        onMediaNotificationChange={(mediaNotification) =>
          remote.updateSettings({ mediaNotification })
        }
        onThemeChange={(theme) => remote.updateSettings({ theme })}
        speaker={remote.speaker}
        onChangeSpeaker={() => {
          setSettingsOpen(false);
          setSetupOpen(true);
        }}
        onForget={() => {
          remote.forgetSpeaker();
          setSettingsOpen(false);
        }}
      />
    </View>
  );
}
