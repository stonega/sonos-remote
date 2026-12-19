import Slider from '@react-native-community/slider';
import {
  Cast,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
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
import {
  Image,
  KeyboardAvoidingView,
  LayoutAnimation,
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
import { Notice } from './Controls';
import type { Palette } from './theme';

const QUICK_SITES = [
  { label: 'YouTube', url: 'https://m.youtube.com' },
  { label: 'YT Music', url: 'https://music.youtube.com' },
  { label: 'Bilibili', url: 'https://m.bilibili.com' },
  { label: 'SoundCloud', url: 'https://m.soundcloud.com' },
];

type ExpandedPanel = 'none' | 'player' | 'address';

const DOCK = {
  bg: '#121214',
  card: '#1D1D21',
  pill: 'rgba(255,255,255,0.08)',
  pillActive: 'rgba(255,255,255,0.16)',
  hairline: 'rgba(255,255,255,0.08)',
  text: '#F7F7F8',
  muted: 'rgba(255,255,255,0.56)',
  subtle: 'rgba(255,255,255,0.38)',
  live: '#4ADE80',
  danger: '#FCA5A5',
  dangerBg: 'rgba(239,68,68,0.16)',
  primaryBg: '#FFFFFF',
  primaryFg: '#111113',
} as const;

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
  const [expanded, setExpanded] = useState<ExpandedPanel>('none');
  const [draftVolume, setDraftVolume] = useState<number | null>(null);
  const [draftPosition, setDraftPosition] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const slidingVolRef = useRef(false);
  const slidingPosRef = useRef(false);
  const lastVolSentAt = useRef(0);
  const autoStartAttemptedRef = useRef(false);

  function setPanel(next: ExpandedPanel) {
    LayoutAnimation.configureNext({
      duration: 180,
      update: { type: LayoutAnimation.Types.easeInEaseOut },
      create: {
        type: LayoutAnimation.Types.easeInEaseOut,
        property: LayoutAnimation.Properties.opacity,
      },
      delete: {
        type: LayoutAnimation.Types.easeInEaseOut,
        property: LayoutAnimation.Properties.opacity,
      },
    });
    setExpanded(next);
  }

  useEffect(() => {
    if (!visible) {
      autoStartAttemptedRef.current = false;
      setExpanded('none');
      return;
    }
    if (!autoStartAttemptedRef.current && connected && !casting && !busy) {
      autoStartAttemptedRef.current = true;
      void onStartCast();
    }
  }, [busy, casting, connected, onStartCast, visible]);

  useEffect(() => {
    if (expanded !== 'address' && webState.url) {
      setAddress(webState.url);
    }
  }, [expanded, webState.url]);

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
    setPanel('none');
    void onNavigate(address);
  }

  function handleHardwareBack() {
    if (expanded !== 'none') {
      setPanel('none');
      return;
    }
    if (webState.canGoBack) {
      void onBack();
    } else {
      onClose();
    }
  }

  const playerExpanded = expanded === 'player';
  const addressExpanded = expanded === 'address';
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
        }}
      >
        <View style={{ flex: 1, backgroundColor: DOCK.bg }}>
          {SonosWebCastNativeView ? (
            <SonosWebCastNativeView initialUrl={initialUrl} style={{ flex: 1, width: '100%' }} />
          ) : (
            <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 }}>
              <Text style={{ color: DOCK.muted, fontSize: 13, textAlign: 'center' }}>
                Built-in web audio casting requires the Android native build.
              </Text>
            </View>
          )}
        </View>

        <View
          style={{
            backgroundColor: DOCK.bg,
            borderTopWidth: 1,
            borderTopColor: DOCK.hairline,
            paddingHorizontal: 12,
            paddingTop: 10,
            paddingBottom: Math.max(10, insets.bottom + 6),
            gap: 8,
          }}
        >
          {error ? (
            <View style={{ gap: 4 }}>
              <Notice palette={palette}>{error}</Notice>
              <Pressable onPress={onClearError} style={{ paddingVertical: 2 }}>
                <Text style={{ color: DOCK.muted, textAlign: 'center', fontSize: 11 }}>
                  Dismiss
                </Text>
              </Pressable>
            </View>
          ) : null}

          {/* Single Unified Player Card — morphs in-place when expanded */}
          {!addressExpanded ? (
            <View
              style={{
                backgroundColor: DOCK.card,
                borderRadius: 16,
                borderWidth: 1,
                borderColor: DOCK.hairline,
                overflow: 'hidden',
              }}
            >
              {!playerExpanded && duration > 0 ? (
                <View
                  style={{ height: 2, backgroundColor: 'rgba(255,255,255,0.08)', width: '100%' }}
                >
                  <View
                    style={{
                      height: 2,
                      width: `${Math.round(progressRatio * 1000) / 10}%`,
                      backgroundColor: DOCK.primaryBg,
                    }}
                  />
                </View>
              ) : null}

              {/* Shared Header Row (same thumbnail + title in both collapsed & expanded states) */}
              <View
                className="flex-row items-center gap-2.5"
                style={{
                  paddingHorizontal: 12,
                  paddingTop: playerExpanded ? 12 : 8,
                  paddingBottom: playerExpanded ? 6 : 8,
                }}
              >
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={
                    playerExpanded ? 'Collapse player controls' : 'Expand player controls'
                  }
                  onPress={() => setPanel(playerExpanded ? 'none' : 'player')}
                  style={({ pressed }) => ({
                    flex: 1,
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 10,
                    opacity: pressed ? 0.78 : 1,
                  })}
                >
                  <View
                    style={{
                      width: playerExpanded ? 42 : 38,
                      height: playerExpanded ? 42 : 38,
                      borderRadius: 10,
                      backgroundColor: DOCK.pill,
                      alignItems: 'center',
                      justifyContent: 'center',
                      overflow: 'hidden',
                    }}
                  >
                    {webState.artwork ? (
                      <Image
                        source={{ uri: webState.artwork }}
                        style={{
                          width: playerExpanded ? 42 : 38,
                          height: playerExpanded ? 42 : 38,
                        }}
                        resizeMode="cover"
                      />
                    ) : (
                      <Globe size={16} strokeWidth={1.7} color={DOCK.muted} />
                    )}
                  </View>

                  <View style={{ flex: 1, gap: 2 }}>
                    <Text
                      numberOfLines={1}
                      style={{
                        color: DOCK.text,
                        fontSize: playerExpanded ? 14 : 13,
                        fontWeight: '600',
                        letterSpacing: -0.15,
                      }}
                    >
                      {webState.title || 'YouTube'}
                    </Text>
                    <View className="flex-row items-center gap-1.5">
                      <View
                        style={{
                          width: 6,
                          height: 6,
                          borderRadius: 3,
                          backgroundColor: casting ? DOCK.live : DOCK.subtle,
                        }}
                      />
                      <Text numberOfLines={1} style={{ color: DOCK.muted, fontSize: 11, flex: 1 }}>
                        {casting
                          ? `${speakerName} · Phone muted`
                          : busy
                            ? `Connecting ${speakerName}…`
                            : 'Tap Cast to play on Sonos'}
                      </Text>
                    </View>
                  </View>
                </Pressable>

                {playerExpanded ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Collapse player controls"
                    onPress={() => setPanel('none')}
                    hitSlop={8}
                    style={({ pressed }) => ({
                      width: 32,
                      height: 32,
                      borderRadius: 16,
                      backgroundColor: DOCK.pill,
                      alignItems: 'center',
                      justifyContent: 'center',
                      opacity: pressed ? 0.65 : 1,
                    })}
                  >
                    <ChevronDown size={17} strokeWidth={2} color={DOCK.text} />
                  </Pressable>
                ) : (
                  <>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={webState.playing ? 'Pause' : 'Play'}
                      onPress={() => void onWebTransport(webState.playing ? 'Pause' : 'Play')}
                      style={({ pressed }) => ({
                        width: 34,
                        height: 34,
                        borderRadius: 17,
                        backgroundColor: DOCK.primaryBg,
                        alignItems: 'center',
                        justifyContent: 'center',
                        opacity: pressed ? 0.78 : 1,
                        transform: [{ scale: pressed ? 0.94 : 1 }],
                      })}
                    >
                      {webState.playing ? (
                        <Pause size={15} color={DOCK.primaryFg} fill={DOCK.primaryFg} />
                      ) : (
                        <Play size={15} color={DOCK.primaryFg} fill={DOCK.primaryFg} />
                      )}
                    </Pressable>

                    {!casting ? (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="Cast web audio to Sonos"
                        disabled={!connected || busy}
                        onPress={() => void onStartCast()}
                        style={({ pressed }) => ({
                          flexDirection: 'row',
                          alignItems: 'center',
                          gap: 5,
                          height: 34,
                          paddingHorizontal: 12,
                          borderRadius: 17,
                          backgroundColor: DOCK.pillActive,
                          opacity: !connected || busy ? 0.4 : pressed ? 0.72 : 1,
                        })}
                      >
                        <Cast size={13} strokeWidth={2} color={DOCK.text} />
                        <Text style={{ color: DOCK.text, fontSize: 12, fontWeight: '600' }}>
                          Cast
                        </Text>
                      </Pressable>
                    ) : null}
                  </>
                )}
              </View>

              {/* Expanded Controls Inside the SAME Card */}
              {playerExpanded ? (
                <View style={{ paddingHorizontal: 14, paddingBottom: 12, paddingTop: 4, gap: 10 }}>
                  {duration > 0 ? (
                    <View style={{ gap: 1 }}>
                      <Slider
                        accessibilityLabel="Web video progress"
                        style={{ width: '100%', height: 24 }}
                        minimumValue={0}
                        maximumValue={duration}
                        value={Math.min(duration, shownPosition)}
                        minimumTrackTintColor={DOCK.primaryBg}
                        maximumTrackTintColor="rgba(255,255,255,0.18)"
                        thumbTintColor={DOCK.primaryBg}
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
                            color: DOCK.muted,
                            fontSize: 10,
                            fontVariant: ['tabular-nums'],
                          }}
                        >
                          {displayTime(shownPosition)}
                        </Text>
                        <Text
                          style={{
                            color: DOCK.muted,
                            fontSize: 10,
                            fontVariant: ['tabular-nums'],
                          }}
                        >
                          {displayTime(duration)}
                        </Text>
                      </View>
                    </View>
                  ) : null}

                  <View className="flex-row items-center justify-between">
                    <View className="flex-row items-center gap-3">
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="Previous video"
                        onPress={() => void onWebTransport('Previous')}
                        style={({ pressed }) => ({
                          width: 34,
                          height: 34,
                          borderRadius: 17,
                          backgroundColor: DOCK.pill,
                          alignItems: 'center',
                          justifyContent: 'center',
                          opacity: pressed ? 0.65 : 1,
                        })}
                      >
                        <SkipBack size={15} strokeWidth={2} color={DOCK.text} />
                      </Pressable>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={webState.playing ? 'Pause' : 'Play'}
                        onPress={() => void onWebTransport(webState.playing ? 'Pause' : 'Play')}
                        style={({ pressed }) => ({
                          width: 40,
                          height: 40,
                          borderRadius: 20,
                          backgroundColor: DOCK.primaryBg,
                          alignItems: 'center',
                          justifyContent: 'center',
                          opacity: pressed ? 0.75 : 1,
                          transform: [{ scale: pressed ? 0.94 : 1 }],
                        })}
                      >
                        {webState.playing ? (
                          <Pause size={17} color={DOCK.primaryFg} fill={DOCK.primaryFg} />
                        ) : (
                          <Play size={17} color={DOCK.primaryFg} fill={DOCK.primaryFg} />
                        )}
                      </Pressable>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="Next video"
                        onPress={() => void onWebTransport('Next')}
                        style={({ pressed }) => ({
                          width: 34,
                          height: 34,
                          borderRadius: 17,
                          backgroundColor: DOCK.pill,
                          alignItems: 'center',
                          justifyContent: 'center',
                          opacity: pressed ? 0.65 : 1,
                        })}
                      >
                        <SkipForward size={15} strokeWidth={2} color={DOCK.text} />
                      </Pressable>
                    </View>

                    {casting ? (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="Stop web audio cast"
                        disabled={busy}
                        onPress={() => {
                          setPanel('none');
                          void onStopCast();
                        }}
                        style={({ pressed }) => ({
                          flexDirection: 'row',
                          alignItems: 'center',
                          gap: 6,
                          backgroundColor: DOCK.dangerBg,
                          borderRadius: 999,
                          paddingHorizontal: 12,
                          paddingVertical: 7,
                          opacity: busy ? 0.45 : pressed ? 0.72 : 1,
                        })}
                      >
                        <Square size={10} color={DOCK.danger} fill={DOCK.danger} />
                        <Text style={{ color: DOCK.danger, fontSize: 12, fontWeight: '600' }}>
                          Stop casting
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
                          gap: 6,
                          backgroundColor: DOCK.primaryBg,
                          borderRadius: 999,
                          paddingHorizontal: 12,
                          paddingVertical: 7,
                          opacity: !connected || busy ? 0.45 : pressed ? 0.72 : 1,
                        })}
                      >
                        <Cast size={12} strokeWidth={2.2} color={DOCK.primaryFg} />
                        <Text style={{ color: DOCK.primaryFg, fontSize: 12, fontWeight: '600' }}>
                          Cast to {speakerName}
                        </Text>
                      </Pressable>
                    )}
                  </View>

                  <View className="flex-row items-center gap-2">
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={muted ? 'Unmute Sonos' : 'Mute Sonos'}
                      disabled={!connected}
                      onPress={onToggleMute}
                      hitSlop={6}
                      style={{ opacity: connected ? 1 : 0.4 }}
                    >
                      {muted ? (
                        <VolumeX size={16} strokeWidth={1.9} color={DOCK.muted} />
                      ) : (
                        <Volume1 size={16} strokeWidth={1.9} color={DOCK.text} />
                      )}
                    </Pressable>
                    <Slider
                      accessibilityLabel="Sonos volume"
                      style={{ flex: 1, height: 28 }}
                      minimumValue={0}
                      maximumValue={100}
                      step={1}
                      value={shownVolume}
                      disabled={!connected}
                      minimumTrackTintColor={DOCK.primaryBg}
                      maximumTrackTintColor="rgba(255,255,255,0.18)"
                      thumbTintColor={DOCK.primaryBg}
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
                    <Volume2 size={15} strokeWidth={1.8} color={DOCK.muted} />
                    <Text
                      style={{
                        color: DOCK.text,
                        fontSize: 11,
                        fontWeight: '600',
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
            </View>
          ) : null}

          {/* Bottom Navigation Bar — morphs in-place into Address & Quick Sites when tapped */}
          {addressExpanded ? (
            <View
              style={{
                backgroundColor: DOCK.card,
                borderRadius: 16,
                borderWidth: 1,
                borderColor: DOCK.hairline,
                padding: 10,
                gap: 10,
              }}
            >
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
                      setPanel('none');
                      void onNavigate(site.url);
                    }}
                    style={({ pressed }) => ({
                      paddingHorizontal: 12,
                      paddingVertical: 6,
                      borderRadius: 999,
                      backgroundColor: DOCK.pill,
                      opacity: pressed ? 0.65 : 1,
                    })}
                  >
                    <Text style={{ color: DOCK.text, fontSize: 12, fontWeight: '500' }}>
                      {site.label}
                    </Text>
                  </Pressable>
                ))}
              </ScrollView>

              <View className="flex-row items-center gap-2">
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Web back"
                  disabled={!webState.canGoBack}
                  onPress={() => void onBack()}
                  style={({ pressed }) => ({
                    width: 34,
                    height: 34,
                    borderRadius: 17,
                    backgroundColor: DOCK.pill,
                    alignItems: 'center',
                    justifyContent: 'center',
                    opacity: !webState.canGoBack ? 0.3 : pressed ? 0.7 : 1,
                  })}
                >
                  <ChevronLeft size={16} strokeWidth={1.9} color={DOCK.text} />
                </Pressable>

                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Web forward"
                  disabled={!webState.canGoForward}
                  onPress={() => void onForward()}
                  style={({ pressed }) => ({
                    width: 34,
                    height: 34,
                    borderRadius: 17,
                    backgroundColor: DOCK.pill,
                    alignItems: 'center',
                    justifyContent: 'center',
                    opacity: !webState.canGoForward ? 0.3 : pressed ? 0.7 : 1,
                  })}
                >
                  <ChevronRight size={16} strokeWidth={1.9} color={DOCK.text} />
                </Pressable>

                <View
                  style={{
                    flex: 1,
                    flexDirection: 'row',
                    alignItems: 'center',
                    backgroundColor: DOCK.pill,
                    borderRadius: 999,
                    paddingHorizontal: 12,
                    gap: 8,
                  }}
                >
                  <Globe size={13} strokeWidth={1.8} color={DOCK.muted} />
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
                    placeholderTextColor={DOCK.subtle}
                    style={{
                      flex: 1,
                      color: DOCK.text,
                      fontSize: 13,
                      paddingVertical: 7,
                    }}
                  />
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Reload page"
                    onPress={() => {
                      setPanel('none');
                      void onReload();
                    }}
                    hitSlop={6}
                  >
                    <RotateCw size={13} strokeWidth={1.9} color={DOCK.muted} />
                  </Pressable>
                </View>

                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Close address bar"
                  onPress={() => setPanel('none')}
                  style={({ pressed }) => ({
                    width: 34,
                    height: 34,
                    borderRadius: 17,
                    backgroundColor: DOCK.pill,
                    alignItems: 'center',
                    justifyContent: 'center',
                    opacity: pressed ? 0.7 : 1,
                  })}
                >
                  <X size={15} strokeWidth={2} color={DOCK.text} />
                </Pressable>
              </View>
            </View>
          ) : (
            <View
              className="flex-row items-center justify-between"
              style={{ paddingHorizontal: 4 }}
            >
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Web back"
                disabled={!webState.canGoBack}
                onPress={() => void onBack()}
                hitSlop={8}
                style={({ pressed }) => ({
                  width: 36,
                  height: 32,
                  alignItems: 'center',
                  justifyContent: 'center',
                  opacity: !webState.canGoBack ? 0.25 : pressed ? 0.6 : 1,
                })}
              >
                <ChevronLeft size={19} strokeWidth={1.9} color={DOCK.text} />
              </Pressable>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Edit URL or switch website"
                onPress={() => setPanel('address')}
                style={({ pressed }) => ({
                  flex: 1,
                  maxWidth: 230,
                  height: 32,
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 6,
                  borderRadius: 999,
                  backgroundColor: DOCK.pill,
                  paddingHorizontal: 14,
                  opacity: pressed ? 0.72 : 1,
                })}
              >
                <Globe size={12} strokeWidth={1.8} color={DOCK.muted} />
                <Text
                  numberOfLines={1}
                  style={{ color: DOCK.text, fontSize: 12, fontWeight: '500', flexShrink: 1 }}
                >
                  {shortHost(webState.url || initialUrl)}
                </Text>
              </Pressable>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Minimize web player"
                onPress={onClose}
                hitSlop={8}
                style={({ pressed }) => ({
                  width: 36,
                  height: 32,
                  alignItems: 'center',
                  justifyContent: 'center',
                  opacity: pressed ? 0.6 : 1,
                })}
              >
                <X size={18} strokeWidth={1.9} color={DOCK.text} />
              </Pressable>
            </View>
          )}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
