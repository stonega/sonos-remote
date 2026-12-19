import Slider from '@react-native-community/slider';
import {
  Cast,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Globe,
  Pause,
  Play,
  RotateCw,
  SkipBack,
  SkipForward,
  Square,
  Volume1,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { Image, Modal, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SonosWebCastNativeView, type WebCastState } from '../../modules/sonos-network';
import { displayTime } from '../player/policy';
import { IconButton, Notice } from './Controls';
import { type Palette, radius } from './theme';

const QUICK_SITES = [
  { label: 'YouTube', url: 'https://m.youtube.com' },
  { label: 'YT Music', url: 'https://music.youtube.com' },
  { label: 'Bilibili', url: 'https://m.bilibili.com' },
  { label: 'SoundCloud', url: 'https://m.soundcloud.com' },
];

export function WebCastSheet({
  visible,
  onClose,
  palette,
  initialUrl,
  webState,
  casting,
  busy,
  connected,
  speakerName,
  volume,
  muted,
  error,
  onClearError,
  onStartCast,
  onStopCast,
  onNavigate,
  onBack,
  onForward,
  onReload,
  onSyncState,
  onWebTransport,
  onWebSeek,
  onSetVolume,
  onToggleMute,
}: {
  visible: boolean;
  onClose: () => void;
  palette: Palette;
  initialUrl: string;
  webState: WebCastState;
  casting: boolean;
  busy: boolean;
  connected: boolean;
  speakerName: string;
  volume: number;
  muted: boolean;
  error: string | null;
  onClearError: () => void;
  onStartCast: () => Promise<boolean>;
  onStopCast: () => Promise<void>;
  onNavigate: (url: string) => Promise<void>;
  onBack: () => Promise<void>;
  onForward: () => Promise<void>;
  onReload: () => Promise<void>;
  onSyncState: () => Promise<void>;
  onWebTransport: (action: 'Play' | 'Pause' | 'Next' | 'Previous') => Promise<void>;
  onWebSeek: (seconds: number) => Promise<void>;
  onSetVolume: (value: number) => void;
  onToggleMute: () => void;
}) {
  const insets = useSafeAreaInsets();
  const [address, setAddress] = useState(webState.url || initialUrl);
  const [editing, setEditing] = useState(false);
  const [playerExpanded, setPlayerExpanded] = useState(true);
  const [draftVolume, setDraftVolume] = useState<number | null>(null);
  const [draftPosition, setDraftPosition] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const slidingVolRef = useRef(false);
  const slidingPosRef = useRef(false);
  const lastVolSentAt = useRef(0);
  const autoStartAttemptedRef = useRef(false);

  useEffect(() => {
    if (!visible) {
      autoStartAttemptedRef.current = false;
      return;
    }
    if (!autoStartAttemptedRef.current && connected && !casting && !busy) {
      autoStartAttemptedRef.current = true;
      void onStartCast();
    }
  }, [busy, casting, connected, onStartCast, visible]);

  useEffect(() => {
    if (!editing && webState.url) {
      setAddress(webState.url);
    }
  }, [editing, webState.url]);

  useEffect(() => {
    if (!visible) return;
    void onSyncState();
    const timer = setInterval(() => {
      void onSyncState();
    }, 1500);
    return () => clearInterval(timer);
  }, [onSyncState, visible]);

  useEffect(() => {
    if (!visible || !webState.playing) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [visible, webState.playing]);

  function submitAddress() {
    setEditing(false);
    void onNavigate(address);
  }

  function handleHardwareBack() {
    if (webState.canGoBack) {
      void onBack();
    } else {
      onClose();
    }
  }

  const shownVolume = Math.round(draftVolume ?? volume);
  const duration = Math.round(webState.duration || 0);
  const livePos = (() => {
    const base = Math.round(webState.position || 0);
    if (!webState.playing) return base;
    const elapsed = webState.updatedAt
      ? Math.max(0, Math.floor((now - webState.updatedAt) / 1000))
      : 0;
    const next = base + elapsed;
    return duration > 0 ? Math.min(duration, next) : next;
  })();
  const shownPosition = draftPosition ?? livePos;

  return (
    <Modal
      visible={visible}
      onRequestClose={handleHardwareBack}
      animationType="slide"
      presentationStyle="fullScreen"
    >
      <View
        style={{
          flex: 1,
          backgroundColor: palette.background,
          paddingTop: insets.top,
          paddingBottom: insets.bottom,
        }}
      >
        <View
          style={{
            paddingHorizontal: 12,
            paddingTop: 8,
            paddingBottom: 8,
            borderBottomWidth: 1,
            borderBottomColor: palette.border,
            gap: 8,
          }}
        >
          <View className="flex-row items-center gap-1.5">
            <IconButton
              icon={ChevronLeft}
              label="Web back"
              disabled={!webState.canGoBack}
              onPress={() => void onBack()}
              palette={palette}
              size={34}
              iconSize={18}
            />
            <IconButton
              icon={ChevronRight}
              label="Web forward"
              disabled={!webState.canGoForward}
              onPress={() => void onForward()}
              palette={palette}
              size={34}
              iconSize={18}
            />
            <View
              style={{
                flex: 1,
                flexDirection: 'row',
                alignItems: 'center',
                backgroundColor: palette.subtleSurface,
                borderWidth: 1,
                borderColor: palette.borderStrong,
                borderRadius: radius.sm,
                paddingHorizontal: 10,
                gap: 6,
              }}
            >
              <Globe size={13} strokeWidth={1.7} color={palette.muted} />
              <TextInput
                accessibilityLabel="Web address or YouTube search"
                value={address}
                onChangeText={setAddress}
                onFocus={() => setEditing(true)}
                onBlur={() => setEditing(false)}
                onSubmitEditing={submitAddress}
                returnKeyType="go"
                autoCapitalize="none"
                autoCorrect={false}
                selectTextOnFocus
                placeholder="Search YouTube or enter URL"
                placeholderTextColor={palette.subtle}
                style={{
                  flex: 1,
                  color: palette.text,
                  fontSize: 13,
                  paddingVertical: 7,
                }}
              />
            </View>
            <IconButton
              icon={RotateCw}
              label="Reload page"
              onPress={() => void onReload()}
              palette={palette}
              size={34}
              iconSize={15}
            />
            <IconButton
              icon={X}
              label="Minimize web player"
              onPress={onClose}
              palette={palette}
              bordered
              size={34}
              iconSize={17}
            />
          </View>

          <View className="flex-row items-center justify-between gap-2">
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ gap: 6 }}
              style={{ flex: 1 }}
            >
              {QUICK_SITES.map((site) => (
                <Pressable
                  key={site.url}
                  accessibilityRole="button"
                  onPress={() => void onNavigate(site.url)}
                  style={({ pressed }) => ({
                    paddingHorizontal: 10,
                    paddingVertical: 5,
                    borderRadius: radius.sm,
                    backgroundColor: palette.subtleSurface,
                    borderWidth: 1,
                    borderColor: palette.border,
                    opacity: pressed ? 0.65 : 1,
                  })}
                >
                  <Text style={{ color: palette.text, fontSize: 11, fontWeight: '600' }}>
                    {site.label}
                  </Text>
                </Pressable>
              ))}
            </ScrollView>

            {casting ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Stop web audio cast"
                disabled={busy}
                onPress={() => void onStopCast()}
                style={({ pressed }) => ({
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 6,
                  backgroundColor: palette.accent,
                  borderRadius: radius.sm,
                  paddingHorizontal: 11,
                  paddingVertical: 6,
                  opacity: busy ? 0.45 : pressed ? 0.72 : 1,
                })}
              >
                <Square size={11} color={palette.accentFg} fill={palette.accentFg} />
                <Text style={{ color: palette.accentFg, fontSize: 12, fontWeight: '600' }}>
                  Stop
                </Text>
              </Pressable>
            ) : (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Cast web audio to Sonos and mute phone"
                disabled={!connected || busy}
                onPress={() => void onStartCast()}
                style={({ pressed }) => ({
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 6,
                  backgroundColor: palette.accent,
                  borderRadius: radius.sm,
                  paddingHorizontal: 11,
                  paddingVertical: 6,
                  opacity: !connected || busy ? 0.45 : pressed ? 0.72 : 1,
                })}
              >
                <Cast size={13} strokeWidth={2} color={palette.accentFg} />
                <Text style={{ color: palette.accentFg, fontSize: 12, fontWeight: '600' }}>
                  Cast
                </Text>
              </Pressable>
            )}
          </View>

          {error ? (
            <View style={{ gap: 4 }}>
              <Notice palette={palette}>{error}</Notice>
              <Pressable onPress={onClearError} style={{ paddingVertical: 2 }}>
                <Text style={{ color: palette.muted, textAlign: 'center', fontSize: 11 }}>
                  Dismiss
                </Text>
              </Pressable>
            </View>
          ) : null}
        </View>

        {SonosWebCastNativeView ? (
          <SonosWebCastNativeView initialUrl={initialUrl} style={{ flex: 1, width: '100%' }} />
        ) : (
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 }}>
            <Text style={{ color: palette.muted, fontSize: 13, textAlign: 'center' }}>
              Built-in web audio casting requires the Android native build.
            </Text>
          </View>
        )}

        <View
          style={{
            paddingHorizontal: 12,
            paddingTop: 10,
            paddingBottom: 10,
            borderTopWidth: 1,
            borderTopColor: palette.borderStrong,
            backgroundColor: palette.subtleSurface,
            gap: 8,
          }}
        >
          <View className="flex-row items-center gap-2.5">
            <View
              style={{
                width: 40,
                height: 40,
                borderRadius: radius.xs,
                backgroundColor: palette.secondary,
                borderWidth: 1,
                borderColor: palette.border,
                alignItems: 'center',
                justifyContent: 'center',
                overflow: 'hidden',
              }}
            >
              {webState.artwork ? (
                <Image
                  source={{ uri: webState.artwork }}
                  style={{ width: 40, height: 40 }}
                  resizeMode="cover"
                />
              ) : (
                <Globe size={17} strokeWidth={1.6} color={palette.muted} />
              )}
            </View>
            <View style={{ flex: 1 }}>
              <Text
                numberOfLines={1}
                style={{ color: palette.text, fontSize: 13, fontWeight: '600' }}
              >
                {webState.title || 'YouTube / Web Player'}
              </Text>
              <View className="flex-row items-center gap-1.5" style={{ marginTop: 2 }}>
                <View
                  style={{
                    width: 6,
                    height: 6,
                    borderRadius: 3,
                    backgroundColor: casting ? palette.statusOk : palette.subtle,
                  }}
                />
                <Text numberOfLines={1} style={{ color: palette.muted, fontSize: 11, flex: 1 }}>
                  {casting
                    ? `${speakerName} · Phone muted${webState.artist ? ` · ${webState.artist}` : ''}`
                    : busy
                      ? `Connecting ${speakerName}…`
                      : `Not casting${webState.artist ? ` · ${webState.artist}` : ''}`}
                </Text>
              </View>
            </View>
            {!playerExpanded ? (
              <IconButton
                icon={webState.playing ? Pause : Play}
                label={webState.playing ? 'Pause' : 'Play'}
                onPress={() => void onWebTransport(webState.playing ? 'Pause' : 'Play')}
                palette={palette}
                size={34}
                iconSize={16}
                filled
              />
            ) : null}
            <IconButton
              icon={playerExpanded ? ChevronDown : ChevronUp}
              label={playerExpanded ? 'Collapse player' : 'Expand player'}
              onPress={() => setPlayerExpanded((prev) => !prev)}
              palette={palette}
              size={32}
              iconSize={16}
            />
          </View>

          {playerExpanded ? (
            <>
              <View style={{ gap: 2 }}>
                <Slider
                  accessibilityLabel="Web video progress"
                  style={{ width: '100%', height: 22 }}
                  minimumValue={0}
                  maximumValue={Math.max(1, duration)}
                  value={duration > 0 ? Math.min(duration, shownPosition) : 0}
                  disabled={duration <= 0}
                  minimumTrackTintColor={palette.accentStrong}
                  maximumTrackTintColor={palette.border}
                  thumbTintColor={palette.accentStrong}
                  onSlidingStart={(value) => {
                    slidingPosRef.current = true;
                    setDraftPosition(value);
                  }}
                  onValueChange={(value) => {
                    if (slidingPosRef.current) setDraftPosition(value);
                  }}
                  onSlidingComplete={(value) => {
                    slidingPosRef.current = false;
                    setDraftPosition(null);
                    void onWebSeek(value);
                  }}
                />
                <View
                  className="flex-row items-center justify-between"
                  style={{ paddingHorizontal: 4 }}
                >
                  <Text
                    style={{ color: palette.subtle, fontSize: 10, fontVariant: ['tabular-nums'] }}
                  >
                    {duration > 0 || shownPosition > 0 ? displayTime(shownPosition) : '—:—'}
                  </Text>
                  <Text
                    style={{ color: palette.subtle, fontSize: 10, fontVariant: ['tabular-nums'] }}
                  >
                    {duration > 0 ? displayTime(duration) : webState.playing ? 'LIVE' : '—:—'}
                  </Text>
                </View>
              </View>

              <View className="flex-row items-center gap-2">
                <View className="flex-row items-center gap-1">
                  <IconButton
                    icon={SkipBack}
                    label="Previous video"
                    onPress={() => void onWebTransport('Previous')}
                    palette={palette}
                    size={34}
                    iconSize={17}
                  />
                  <IconButton
                    icon={webState.playing ? Pause : Play}
                    label={webState.playing ? 'Pause' : 'Play'}
                    onPress={() => void onWebTransport(webState.playing ? 'Pause' : 'Play')}
                    palette={palette}
                    size={40}
                    iconSize={18}
                    filled
                  />
                  <IconButton
                    icon={SkipForward}
                    label="Next video"
                    onPress={() => void onWebTransport('Next')}
                    palette={palette}
                    size={34}
                    iconSize={17}
                  />
                </View>

                <View
                  style={{
                    width: 1,
                    height: 22,
                    backgroundColor: palette.border,
                    marginHorizontal: 2,
                  }}
                />

                <View className="flex-row items-center" style={{ flex: 1 }}>
                  <IconButton
                    icon={muted ? VolumeX : Volume1}
                    label={muted ? 'Unmute Sonos' : 'Mute Sonos'}
                    disabled={!connected}
                    onPress={onToggleMute}
                    palette={palette}
                    size={32}
                    iconSize={16}
                  />
                  <Slider
                    accessibilityLabel="Sonos volume"
                    style={{ flex: 1, height: 30 }}
                    minimumValue={0}
                    maximumValue={100}
                    step={1}
                    value={shownVolume}
                    disabled={!connected}
                    minimumTrackTintColor={palette.accentStrong}
                    maximumTrackTintColor={palette.border}
                    thumbTintColor={palette.accentStrong}
                    onSlidingStart={(value) => {
                      slidingVolRef.current = true;
                      setDraftVolume(Math.round(value));
                    }}
                    onValueChange={(value) => {
                      if (!slidingVolRef.current) return;
                      const rounded = Math.round(value);
                      setDraftVolume(rounded);
                      const ts = Date.now();
                      if (ts - lastVolSentAt.current >= 90) {
                        lastVolSentAt.current = ts;
                        onSetVolume(rounded);
                      }
                    }}
                    onSlidingComplete={(value) => {
                      slidingVolRef.current = false;
                      const rounded = Math.round(value);
                      setDraftVolume(null);
                      lastVolSentAt.current = Date.now();
                      onSetVolume(rounded);
                    }}
                  />
                  <Volume2
                    size={14}
                    strokeWidth={1.7}
                    color={palette.muted}
                    style={{ marginRight: 4 }}
                  />
                  <Text
                    style={{
                      color: palette.muted,
                      fontSize: 11,
                      fontVariant: ['tabular-nums'],
                      minWidth: 26,
                      textAlign: 'right',
                    }}
                  >
                    {`${shownVolume}%`}
                  </Text>
                </View>
              </View>
            </>
          ) : null}
        </View>
      </View>
    </Modal>
  );
}
