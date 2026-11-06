import '../global.css';
import Slider from '@react-native-community/slider';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StatusBar } from 'expo-status-bar';
import {
  AudioLines,
  ChevronDown,
  House,
  Monitor,
  Pause,
  Play,
  RefreshCw,
  Settings2,
  SkipBack,
  SkipForward,
  Square,
  Volume1,
  Volume2,
  VolumeX,
  Wifi,
} from 'lucide-react-native';
import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  Text,
  useColorScheme,
  useWindowDimensions,
  View,
} from 'react-native';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { displayTime, supports } from './player/policy';
import { useRemote } from './player/useRemote';
import { Artwork } from './ui/Artwork';
import { Button, IconButton, Notice } from './ui/Controls';
import { SettingsSheet } from './ui/SettingsSheet';
import { SetupSheet } from './ui/SetupSheet';
import { themes } from './ui/theme';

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
  const [volume, setVolume] = useState<number | null>(null);
  const [position, setPosition] = useState<number | null>(null);
  const snapshot = remote.snapshot;
  const playing = snapshot?.state === 'PLAYING';
  const centralAction = playing ? (supports(snapshot, 'Pause') ? 'Pause' : 'Stop') : 'Play';
  const disabled = !remote.connected || remote.commandPending;
  const artSize = Math.round(Math.min(width - 112, Math.max(190, height * 0.31), 310));

  // biome-ignore lint/correctness/useExhaustiveDependencies: A speaker change must discard drafts from the previous speaker.
  useEffect(() => {
    setVolume(null);
    setPosition(null);
  }, [remote.speaker?.id]);

  const text = palette.text;
  const muted = palette.muted;
  return (
    <View style={{ flex: 1, backgroundColor: palette.background }}>
      <StatusBar style={palette.status} />
      <ScrollView
        contentContainerStyle={{
          paddingTop: insets.top + 10,
          paddingBottom: insets.bottom + 14,
          paddingHorizontal: 24,
          minHeight: height,
        }}
      >
        <View className="flex-row items-center justify-between" style={{ marginBottom: 25 }}>
          <View className="flex-row items-center gap-3">
            <View
              style={{
                width: 42,
                height: 42,
                backgroundColor: palette.secondary,
                borderRadius: 15,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <House size={21} strokeWidth={1.7} color={text} />
            </View>
            <Text style={{ color: text, fontSize: 16, fontWeight: '600', letterSpacing: -0.3 }}>
              Sonos Remote
            </Text>
          </View>
          <IconButton
            icon={Settings2}
            label="Open settings"
            onPress={() => setSettingsOpen(true)}
            palette={palette}
          />
        </View>

        {!remote.hydrated ? (
          <View style={{ padding: 80 }}>
            <ActivityIndicator color={palette.accentStrong} accessibilityLabel="Loading settings" />
          </View>
        ) : remote.speaker ? (
          <>
            <View className="flex-row items-start justify-between" style={{ marginBottom: 24 }}>
              <View style={{ flex: 1 }}>
                <Text
                  style={{
                    color: muted,
                    fontSize: 11,
                    fontWeight: '500',
                    letterSpacing: 2.2,
                    marginBottom: 8,
                  }}
                >
                  A LITTLE MUSIC, A LITTLE HOME
                </Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Choose speaker"
                  onPress={() => setSetupOpen(true)}
                  style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}
                >
                  <Text
                    numberOfLines={1}
                    style={{
                      color: text,
                      fontSize: 30,
                      fontWeight: '600',
                      letterSpacing: -0.9,
                      flexShrink: 1,
                    }}
                  >
                    {remote.speaker.name}
                  </Text>
                  <ChevronDown size={21} color={muted} />
                </Pressable>
              </View>
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 5,
                  backgroundColor: palette.secondary,
                  borderRadius: 20,
                  paddingHorizontal: 10,
                  paddingVertical: 7,
                  marginTop: 22,
                }}
              >
                <View
                  style={{
                    width: 6,
                    height: 6,
                    borderRadius: 3,
                    backgroundColor: remote.connected ? palette.accentStrong : muted,
                  }}
                />
                <Text style={{ color: muted, fontSize: 11 }}>
                  {remote.connected ? 'Connected' : 'Connecting'}
                </Text>
              </View>
            </View>

            <View
              style={{
                backgroundColor: palette.surface,
                borderRadius: 34,
                paddingTop: 25,
                paddingHorizontal: 22,
                paddingBottom: 20,
                alignItems: 'center',
              }}
            >
              <Artwork uri={snapshot?.artwork ?? null} palette={palette} size={artSize} />
              <View style={{ paddingTop: 23, width: '100%', alignItems: 'center' }}>
                <Text
                  numberOfLines={2}
                  style={{
                    color: text,
                    fontSize: 23,
                    fontWeight: '600',
                    letterSpacing: -0.5,
                    textAlign: 'center',
                  }}
                >
                  {snapshot?.title ||
                    (remote.loading ? 'Finding the rhythm…' : 'Ready when you are')}
                </Text>
                <Text numberOfLines={1} style={{ color: muted, fontSize: 15, marginTop: 6 }}>
                  {snapshot?.artist ||
                    (snapshot?.state === 'TRANSITIONING'
                      ? 'Getting your music ready'
                      : 'Your Sonos, at your fingertips')}
                </Text>
              </View>
              <View style={{ width: '100%', marginTop: 14 }}>
                <Slider
                  accessibilityLabel="Track progress"
                  accessibilityValue={{
                    min: 0,
                    max: Math.max(1, snapshot?.duration ?? 0),
                    now: position ?? snapshot?.position ?? 0,
                  }}
                  style={{ width: '100%', height: 30 }}
                  minimumValue={0}
                  maximumValue={Math.max(1, snapshot?.duration ?? 0)}
                  value={position ?? snapshot?.position ?? 0}
                  disabled={disabled || !supports(snapshot, 'Seek') || !snapshot?.duration}
                  minimumTrackTintColor={palette.accentStrong}
                  maximumTrackTintColor={palette.border}
                  thumbTintColor={palette.accentStrong}
                  onValueChange={setPosition}
                  onSlidingComplete={(value) =>
                    remote.run((client) => client.seek(value), {
                      onSettled: () => setPosition(null),
                    })
                  }
                />
                <View
                  className="flex-row items-center justify-between"
                  style={{ paddingHorizontal: 6 }}
                >
                  <Text style={{ color: muted, fontSize: 11, fontVariant: ['tabular-nums'] }}>
                    {snapshot?.duration ? displayTime(position ?? snapshot.position) : '—:—'}
                  </Text>
                  <Text style={{ color: muted, fontSize: 11, fontVariant: ['tabular-nums'] }}>
                    {snapshot?.duration
                      ? displayTime(snapshot.duration)
                      : snapshot?.title
                        ? 'LIVE'
                        : '—:—'}
                  </Text>
                </View>
              </View>
              <View
                className="flex-row items-center justify-center gap-6"
                style={{ marginTop: 13 }}
              >
                <IconButton
                  icon={SkipBack}
                  label="Previous track"
                  disabled={disabled || !supports(snapshot, 'Previous')}
                  onPress={() => remote.run((client) => client.transport('Previous'))}
                  palette={palette}
                />
                <IconButton
                  icon={playing ? (centralAction === 'Stop' ? Square : Pause) : Play}
                  label={centralAction}
                  disabled={disabled || !supports(snapshot, centralAction)}
                  onPress={() => remote.run((client) => client.transport(centralAction))}
                  palette={palette}
                  size={76}
                  filled
                />
                <IconButton
                  icon={SkipForward}
                  label="Next track"
                  disabled={disabled || !supports(snapshot, 'Next')}
                  onPress={() => remote.run((client) => client.transport('Next'))}
                  palette={palette}
                />
              </View>
            </View>

            <View
              style={{
                backgroundColor: palette.secondary,
                borderRadius: 26,
                paddingHorizontal: 17,
                paddingTop: 15,
                paddingBottom: 8,
                marginTop: 16,
              }}
            >
              <View
                className="flex-row items-center justify-between"
                style={{ paddingHorizontal: 5 }}
              >
                <Text style={{ color: text, fontSize: 13, fontWeight: '500' }}>
                  Just the right volume
                </Text>
                <Text style={{ color: muted, fontSize: 13, fontVariant: ['tabular-nums'] }}>
                  {snapshot?.muted ? 'Muted' : `${Math.round(volume ?? snapshot?.volume ?? 0)}%`}
                </Text>
              </View>
              <View className="flex-row items-center gap-1">
                <IconButton
                  icon={snapshot?.muted ? VolumeX : Volume1}
                  label={snapshot?.muted ? 'Unmute speaker' : 'Mute speaker'}
                  disabled={disabled}
                  onPress={() => remote.run((client) => client.setMute(!snapshot?.muted))}
                  palette={palette}
                />
                <Slider
                  accessibilityLabel="Speaker volume"
                  accessibilityValue={{
                    min: 0,
                    max: 100,
                    now: Math.round(volume ?? snapshot?.volume ?? 0),
                  }}
                  style={{ flex: 1, height: 44 }}
                  minimumValue={0}
                  maximumValue={100}
                  step={1}
                  value={volume ?? snapshot?.volume ?? 0}
                  disabled={disabled}
                  minimumTrackTintColor={palette.accentStrong}
                  maximumTrackTintColor={palette.border}
                  thumbTintColor={palette.accentStrong}
                  onValueChange={setVolume}
                  onSlidingComplete={(value) =>
                    remote.run((client) => client.setVolume(value), {
                      onSettled: () => setVolume(null),
                    })
                  }
                />
                <Volume2 color={muted} size={20} style={{ marginRight: 6 }} />
              </View>
            </View>

            {remote.error ? (
              <View style={{ marginTop: 14, gap: 8 }}>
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
              <View style={{ marginTop: 14 }}>
                <Notice palette={palette}>{remote.commandError}</Notice>
                <Pressable
                  accessibilityRole="button"
                  onPress={remote.clearCommandError}
                  style={{ padding: 12 }}
                >
                  <Text style={{ color: muted, textAlign: 'center' }}>Dismiss</Text>
                </Pressable>
              </View>
            ) : null}

            <View
              className="flex-row items-center justify-center gap-2"
              style={{ marginTop: 22, paddingBottom: 6 }}
            >
              {remote.awake ? (
                <Monitor size={13} color={muted} />
              ) : (
                <AudioLines size={14} color={muted} />
              )}
              <Text style={{ color: muted, fontSize: 11 }}>
                {remote.awake
                  ? 'Screen stays on while the music plays'
                  : playing
                    ? 'Enjoy the moment'
                    : snapshot?.state === 'PAUSED_PLAYBACK'
                      ? 'A moment of quiet'
                      : 'Made for music at home'}
              </Text>
            </View>
          </>
        ) : (
          <>
            <Text style={{ color: muted, fontSize: 11, letterSpacing: 2.3, marginTop: 10 }}>
              WELCOME HOME
            </Text>
            <Text
              style={{
                color: text,
                fontSize: 38,
                fontWeight: '600',
                letterSpacing: -1.4,
                lineHeight: 45,
                marginTop: 12,
              }}
            >
              A little more{'\n'}music at home.
            </Text>
            <View style={{ alignItems: 'center', paddingVertical: 34 }}>
              <Artwork uri={null} palette={palette} size={Math.min(width - 80, 310)} />
            </View>
            <View style={{ backgroundColor: palette.surface, borderRadius: 28, padding: 24 }}>
              <View className="flex-row items-center gap-2">
                <Wifi size={18} color={palette.accentStrong} />
                <Text style={{ color: text, fontSize: 18, fontWeight: '600' }}>
                  Your speaker. One simple remote.
                </Text>
              </View>
              <Text
                style={{
                  color: muted,
                  fontSize: 15,
                  lineHeight: 24,
                  marginTop: 12,
                  marginBottom: 22,
                }}
              >
                Your favorite sound, a little closer. Connect your Sonos and settle into the music.
              </Text>
              <Button
                title="Connect my Sonos"
                palette={palette}
                onPress={() => setSetupOpen(true)}
              />
            </View>
            {remote.error ? (
              <View style={{ marginTop: 16 }}>
                <Notice palette={palette}>{remote.error}</Notice>
              </View>
            ) : null}
            <View className="flex-row items-center justify-center gap-2" style={{ marginTop: 26 }}>
              <RefreshCw size={13} color={muted} />
              <Text style={{ color: muted, fontSize: 12 }}>Connect once. Come back anytime.</Text>
            </View>
          </>
        )}
      </ScrollView>
      <SetupSheet
        visible={setupOpen}
        onClose={() => setSetupOpen(false)}
        palette={palette}
        onSelect={remote.selectSpeaker}
        onConnect={remote.connectAddress}
        connecting={remote.connecting}
        connectionError={remote.error}
      />
      <SettingsSheet
        visible={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        palette={palette}
        keepAwake={remote.settings.keepAwake}
        theme={remote.settings.theme}
        onAwakeChange={(keepAwake) => remote.updateSettings({ keepAwake })}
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
