import Slider from '@react-native-community/slider';
import {
  Cast,
  ChevronLeft,
  ChevronRight,
  Globe,
  Pause,
  Play,
  RotateCw,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Square,
  Volume1,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import {
  Image,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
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

type DockDrawer = 'none' | 'controls' | 'address';

function shortHost(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    return parsed.hostname.replace(/^www\./, '');
  } catch {
    return rawUrl || 'm.youtube.com';
  }
}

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
  const [drawer, setDrawer] = useState<DockDrawer>('none');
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
      setDrawer('none');
      return;
    }
    if (!autoStartAttemptedRef.current && connected && !casting && !busy) {
      autoStartAttemptedRef.current = true;
      void onStartCast();
    }
  }, [busy, casting, connected, onStartCast, visible]);

  useEffect(() => {
    if (drawer !== 'address' && webState.url) {
      setAddress(webState.url);
    }
  }, [drawer, webState.url]);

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
    setDrawer('none');
    void onNavigate(address);
  }

  function handleHardwareBack() {
    if (drawer !== 'none') {
      setDrawer('none');
      return;
    }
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
  const progressRatio = duration > 0 ? Math.max(0, Math.min(1, shownPosition / duration)) : 0;

  return (
    <Modal
      visible={visible}
      onRequestClose={handleHardwareBack}
      animationType="slide"
      presentationStyle="fullScreen"
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={{
          flex: 1,
          backgroundColor: palette.background,
          paddingTop: insets.top,
          paddingBottom: insets.bottom,
        }}
      >
        <View style={{ flex: 1 }}>
          {SonosWebCastNativeView ? (
            <SonosWebCastNativeView initialUrl={initialUrl} style={{ flex: 1, width: '100%' }} />
          ) : (
            <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 }}>
              <Text style={{ color: palette.muted, fontSize: 13, textAlign: 'center' }}>
                Built-in web audio casting requires the Android native build.
              </Text>
            </View>
          )}
        </View>

        <View
          style={{
            backgroundColor: palette.background,
            borderTopWidth: 1,
            borderTopColor: palette.border,
          }}
        >
          {duration > 0 ? (
            <View style={{ height: 2, backgroundColor: palette.border, width: '100%' }}>
              <View
                style={{
                  height: 2,
                  width: `${Math.round(progressRatio * 1000) / 10}%`,
                  backgroundColor: palette.accentStrong,
                }}
              />
            </View>
          ) : null}

          <View style={{ paddingHorizontal: 10, paddingTop: 7, paddingBottom: 7, gap: 7 }}>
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

            {drawer === 'address' ? (
              <View
                style={{
                  backgroundColor: palette.subtleSurface,
                  borderRadius: 12,
                  borderWidth: 1,
                  borderColor: palette.border,
                  padding: 8,
                  gap: 8,
                }}
              >
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    backgroundColor: palette.surface,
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
                    autoFocus
                    value={address}
                    onChangeText={setAddress}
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
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Close address bar"
                    onPress={() => setDrawer('none')}
                    hitSlop={6}
                  >
                    <X size={15} color={palette.muted} />
                  </Pressable>
                </View>

                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={{ gap: 6 }}
                >
                  {QUICK_SITES.map((site) => (
                    <Pressable
                      key={site.url}
                      accessibilityRole="button"
                      onPress={() => {
                        setDrawer('none');
                        void onNavigate(site.url);
                      }}
                      style={({ pressed }) => ({
                        paddingHorizontal: 10,
                        paddingVertical: 5,
                        borderRadius: 999,
                        backgroundColor: palette.surface,
                        borderWidth: 1,
                        borderColor: palette.borderStrong,
                        opacity: pressed ? 0.65 : 1,
                      })}
                    >
                      <Text style={{ color: palette.text, fontSize: 11, fontWeight: '600' }}>
                        {site.label}
                      </Text>
                    </Pressable>
                  ))}
                </ScrollView>
              </View>
            ) : null}

            {drawer === 'controls' ? (
              <View
                style={{
                  backgroundColor: palette.subtleSurface,
                  borderRadius: 12,
                  borderWidth: 1,
                  borderColor: palette.border,
                  paddingHorizontal: 10,
                  paddingVertical: 8,
                  gap: 6,
                }}
              >
                {duration > 0 ? (
                  <View style={{ gap: 1 }}>
                    <Slider
                      accessibilityLabel="Web video progress"
                      style={{ width: '100%', height: 22 }}
                      minimumValue={0}
                      maximumValue={duration}
                      value={Math.min(duration, shownPosition)}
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
                        style={{
                          color: palette.subtle,
                          fontSize: 10,
                          fontVariant: ['tabular-nums'],
                        }}
                      >
                        {displayTime(shownPosition)}
                      </Text>
                      <Text
                        style={{
                          color: palette.subtle,
                          fontSize: 10,
                          fontVariant: ['tabular-nums'],
                        }}
                      >
                        {displayTime(duration)}
                      </Text>
                    </View>
                  </View>
                ) : null}

                <View className="flex-row items-center gap-1">
                  <IconButton
                    icon={muted ? VolumeX : Volume1}
                    label={muted ? 'Unmute Sonos' : 'Mute Sonos'}
                    disabled={!connected}
                    onPress={onToggleMute}
                    palette={palette}
                    size={30}
                    iconSize={16}
                  />
                  <Slider
                    accessibilityLabel="Sonos volume"
                    style={{ flex: 1, height: 28 }}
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
                  <Volume2 size={14} strokeWidth={1.7} color={palette.muted} />
                  <Text
                    style={{
                      color: palette.muted,
                      fontSize: 11,
                      fontVariant: ['tabular-nums'],
                      minWidth: 28,
                      textAlign: 'right',
                    }}
                  >
                    {`${shownVolume}%`}
                  </Text>
                </View>
              </View>
            ) : null}

            {/* Row 1: Compact Mini Player */}
            <View className="flex-row items-center gap-2">
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Toggle Sonos volume and seek controls"
                onPress={() => setDrawer((prev) => (prev === 'controls' ? 'none' : 'controls'))}
                style={({ pressed }) => ({
                  flex: 1,
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 8,
                  opacity: pressed ? 0.72 : 1,
                })}
              >
                <View
                  style={{
                    width: 34,
                    height: 34,
                    borderRadius: 8,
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
                      style={{ width: 34, height: 34 }}
                      resizeMode="cover"
                    />
                  ) : (
                    <Globe size={15} strokeWidth={1.6} color={palette.muted} />
                  )}
                </View>
                <View style={{ flex: 1 }}>
                  <Text
                    numberOfLines={1}
                    style={{ color: palette.text, fontSize: 12, fontWeight: '600' }}
                  >
                    {webState.title || 'YouTube'}
                  </Text>
                  <View className="flex-row items-center gap-1" style={{ marginTop: 1 }}>
                    <View
                      style={{
                        width: 5,
                        height: 5,
                        borderRadius: 2.5,
                        backgroundColor: casting ? palette.statusOk : palette.subtle,
                      }}
                    />
                    <Text numberOfLines={1} style={{ color: palette.muted, fontSize: 10, flex: 1 }}>
                      {casting
                        ? `${speakerName} · Muted${duration > 0 ? ` · ${displayTime(shownPosition)}/${displayTime(duration)}` : ''}`
                        : busy
                          ? `Connecting ${speakerName}…`
                          : 'Not casting'}
                    </Text>
                  </View>
                </View>
              </Pressable>

              <View className="flex-row items-center gap-0.5">
                <IconButton
                  icon={SkipBack}
                  label="Previous video"
                  onPress={() => void onWebTransport('Previous')}
                  palette={palette}
                  size={30}
                  iconSize={15}
                />
                <IconButton
                  icon={webState.playing ? Pause : Play}
                  label={webState.playing ? 'Pause' : 'Play'}
                  onPress={() => void onWebTransport(webState.playing ? 'Pause' : 'Play')}
                  palette={palette}
                  size={34}
                  iconSize={15}
                  filled
                />
                <IconButton
                  icon={SkipForward}
                  label="Next video"
                  onPress={() => void onWebTransport('Next')}
                  palette={palette}
                  size={30}
                  iconSize={15}
                />
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Adjust Sonos volume and seek"
                  onPress={() => setDrawer((prev) => (prev === 'controls' ? 'none' : 'controls'))}
                  style={({ pressed }) => ({
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 4,
                    paddingHorizontal: 8,
                    paddingVertical: 5,
                    marginLeft: 2,
                    borderRadius: 999,
                    backgroundColor: drawer === 'controls' ? palette.accent : palette.subtleSurface,
                    borderWidth: 1,
                    borderColor: drawer === 'controls' ? palette.accent : palette.border,
                    opacity: pressed ? 0.72 : 1,
                  })}
                >
                  {muted ? (
                    <VolumeX
                      size={12}
                      strokeWidth={2}
                      color={drawer === 'controls' ? palette.accentFg : palette.muted}
                    />
                  ) : (
                    <SlidersHorizontal
                      size={11}
                      strokeWidth={2}
                      color={drawer === 'controls' ? palette.accentFg : palette.muted}
                    />
                  )}
                  <Text
                    style={{
                      color: drawer === 'controls' ? palette.accentFg : palette.text,
                      fontSize: 11,
                      fontWeight: '600',
                      fontVariant: ['tabular-nums'],
                    }}
                  >
                    {`${shownVolume}%`}
                  </Text>
                </Pressable>
              </View>
            </View>

            {/* Row 2: Compact Thumb-Zone Browser + Cast Bar */}
            <View className="flex-row items-center gap-1.5">
              <IconButton
                icon={ChevronLeft}
                label="Web back"
                disabled={!webState.canGoBack}
                onPress={() => void onBack()}
                palette={palette}
                size={32}
                iconSize={17}
              />
              <IconButton
                icon={ChevronRight}
                label="Web forward"
                disabled={!webState.canGoForward}
                onPress={() => void onForward()}
                palette={palette}
                size={32}
                iconSize={17}
              />

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Edit URL or choose site"
                onPress={() => setDrawer((prev) => (prev === 'address' ? 'none' : 'address'))}
                style={({ pressed }) => ({
                  flex: 1,
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  backgroundColor: palette.subtleSurface,
                  borderWidth: 1,
                  borderColor: drawer === 'address' ? palette.accent : palette.borderStrong,
                  borderRadius: 999,
                  paddingLeft: 10,
                  paddingRight: 6,
                  height: 32,
                  gap: 6,
                  opacity: pressed ? 0.75 : 1,
                })}
              >
                <View className="flex-row items-center gap-1.5" style={{ flex: 1 }}>
                  <Globe size={12} strokeWidth={1.8} color={palette.muted} />
                  <Text
                    numberOfLines={1}
                    style={{ color: palette.text, fontSize: 12, fontWeight: '500', flexShrink: 1 }}
                  >
                    {shortHost(webState.url || initialUrl)}
                  </Text>
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Reload page"
                  onPress={(event) => {
                    event.stopPropagation();
                    void onReload();
                  }}
                  hitSlop={6}
                  style={{ padding: 4 }}
                >
                  <RotateCw size={12} strokeWidth={1.9} color={palette.muted} />
                </Pressable>
              </Pressable>

              {casting ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Stop web audio cast"
                  disabled={busy}
                  onPress={() => void onStopCast()}
                  style={({ pressed }) => ({
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 4,
                    backgroundColor: palette.accent,
                    borderRadius: 999,
                    paddingHorizontal: 10,
                    height: 32,
                    opacity: busy ? 0.45 : pressed ? 0.72 : 1,
                  })}
                >
                  <Square size={9} color={palette.accentFg} fill={palette.accentFg} />
                  <Text style={{ color: palette.accentFg, fontSize: 11, fontWeight: '600' }}>
                    Stop
                  </Text>
                </Pressable>
              ) : (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Cast web audio to Sonos"
                  disabled={!connected || busy}
                  onPress={() => void onStartCast()}
                  style={({ pressed }) => ({
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 4,
                    backgroundColor: palette.accent,
                    borderRadius: 999,
                    paddingHorizontal: 10,
                    height: 32,
                    opacity: !connected || busy ? 0.45 : pressed ? 0.72 : 1,
                  })}
                >
                  <Cast size={12} strokeWidth={2} color={palette.accentFg} />
                  <Text style={{ color: palette.accentFg, fontSize: 11, fontWeight: '600' }}>
                    Cast
                  </Text>
                </Pressable>
              )}

              <IconButton
                icon={X}
                label="Minimize web player"
                onPress={onClose}
                palette={palette}
                bordered
                size={32}
                iconSize={15}
              />
            </View>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
