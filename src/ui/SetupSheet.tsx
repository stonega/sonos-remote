import {
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Radio,
  RefreshCw,
  Speaker as SpeakerIcon,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react-native';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Animated,
  Easing,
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
import { message } from '../player/useRemote';
import { discoverSpeakers } from '../sonos/discovery';
import type { Speaker } from '../sonos/types';
import { Button, IconButton, Notice, Spinner } from './Controls';
import { type Palette, radius } from './theme';

function speakerHost(origin: string): string {
  try {
    return new URL(origin).hostname;
  } catch {
    return origin;
  }
}

function ScanningPulse({ palette }: { palette: Palette }) {
  const pulse = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    pulse.setValue(0);
    const loop = Animated.loop(
      Animated.timing(pulse, {
        toValue: 1,
        duration: 1800,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }),
    );
    loop.start();
    return () => loop.stop();
  }, [pulse]);

  const scale = pulse.interpolate({ inputRange: [0, 1], outputRange: [0.92, 1.55] });
  const opacity = pulse.interpolate({ inputRange: [0, 0.25, 1], outputRange: [0.35, 0.25, 0] });

  return (
    <View style={{ width: 84, height: 84, alignItems: 'center', justifyContent: 'center' }}>
      <Animated.View
        style={{
          position: 'absolute',
          width: 56,
          height: 56,
          borderRadius: radius.md,
          borderWidth: 1,
          borderColor: palette.text,
          transform: [{ scale }],
          opacity,
        }}
      />
      <View
        style={{
          width: 52,
          height: 52,
          borderRadius: radius.md,
          backgroundColor: palette.subtleSurface,
          borderWidth: 1,
          borderColor: palette.borderStrong,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Radio size={22} color={palette.text} strokeWidth={1.7} />
      </View>
    </View>
  );
}

export function SetupSheet({
  visible,
  onClose,
  palette,
  currentSpeakerId = null,
  onSelect,
  onConnect,
  connecting,
  connectionError,
}: {
  visible: boolean;
  onClose: () => void;
  palette: Palette;
  currentSpeakerId?: string | null;
  onSelect: (speaker: Speaker) => void;
  onConnect: (address: string) => Promise<boolean>;
  connecting: boolean;
  connectionError: string | null;
}) {
  const [scanning, setScanning] = useState(false);
  const [searched, setSearched] = useState(false);
  const [speakers, setSpeakers] = useState<Speaker[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [address, setAddress] = useState('');
  const [manualOpen, setManualOpen] = useState(false);
  const scanSequence = useRef(0);
  const insets = useSafeAreaInsets();

  const scan = useCallback(async () => {
    const id = ++scanSequence.current;
    setScanning(true);
    setError(null);
    try {
      const found = await discoverSpeakers();
      if (scanSequence.current !== id) return;
      setSpeakers(found);
      setSearched(true);
      if (found.length === 0) setManualOpen(true);
    } catch (caught) {
      if (scanSequence.current !== id) return;
      setError(message(caught));
      setSearched(true);
      setManualOpen(true);
    } finally {
      if (scanSequence.current === id) setScanning(false);
    }
  }, []);

  useEffect(() => {
    if (visible) {
      setManualOpen(Boolean(connectionError));
      void scan();
      return () => {
        scanSequence.current++;
      };
    }
    scanSequence.current++;
    setScanning(false);
    return undefined;
  }, [visible, scan, connectionError]);

  useEffect(() => {
    if (connectionError) setManualOpen(true);
  }, [connectionError]);

  async function submitAddress() {
    const value = address.trim();
    if (!value || connecting) return;
    const connected = await onConnect(value);
    if (connected) onClose();
  }

  return (
    <Modal
      visible={visible}
      onRequestClose={onClose}
      animationType="slide"
      presentationStyle="fullScreen"
    >
      <KeyboardAvoidingView
        style={{ flex: 1, backgroundColor: palette.background, paddingTop: insets.top }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{
            paddingHorizontal: 22,
            paddingTop: 10,
            paddingBottom: Math.max(36, insets.bottom + 16),
          }}
        >
          <View
            className="flex-row items-center justify-between"
            style={{
              paddingBottom: 14,
              borderBottomWidth: 1,
              borderBottomColor: palette.border,
              marginBottom: 20,
            }}
          >
            <View>
              <Text
                style={{
                  color: palette.muted,
                  fontSize: 11,
                  fontWeight: '600',
                  letterSpacing: 1.5,
                }}
              >
                HOME WI-FI
              </Text>
              <Text
                style={{
                  color: palette.text,
                  fontSize: 22,
                  fontWeight: '600',
                  letterSpacing: -0.4,
                  marginTop: 2,
                }}
              >
                Connect a speaker
              </Text>
            </View>
            <IconButton
              icon={X}
              label="Close speaker setup"
              onPress={onClose}
              palette={palette}
              bordered
              size={38}
              iconSize={18}
            />
          </View>

          <Text
            style={{
              color: palette.muted,
              fontSize: 14,
              lineHeight: 21,
              marginBottom: 18,
            }}
          >
            Ensure your phone and Sonos are connected to the same local Wi-Fi network.
          </Text>

          <View
            style={{
              backgroundColor: palette.surface,
              borderRadius: radius.md,
              borderWidth: 1,
              borderColor: palette.border,
              padding: 16,
              gap: 14,
            }}
          >
            <View className="flex-row items-center justify-between" style={{ gap: 12 }}>
              <View className="flex-row items-center gap-2" style={{ flex: 1 }}>
                <Text style={{ color: palette.text, fontSize: 15, fontWeight: '600' }}>
                  Nearby speakers
                </Text>
                {speakers.length > 0 ? (
                  <View
                    style={{
                      backgroundColor: palette.secondary,
                      borderRadius: radius.xs,
                      paddingHorizontal: 7,
                      paddingVertical: 2,
                    }}
                  >
                    <Text
                      style={{
                        color: palette.text,
                        fontSize: 11,
                        fontWeight: '600',
                        fontVariant: ['tabular-nums'],
                      }}
                    >
                      {speakers.length}
                    </Text>
                  </View>
                ) : null}
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Find my Sonos"
                accessibilityState={{ disabled: scanning || connecting, busy: scanning }}
                disabled={scanning || connecting}
                onPress={() => void scan()}
                style={({ pressed }) => ({
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 6,
                  backgroundColor: palette.surface,
                  borderWidth: 1,
                  borderColor: palette.borderStrong,
                  borderRadius: radius.sm,
                  paddingHorizontal: 11,
                  paddingVertical: 7,
                  opacity: scanning || connecting ? 0.55 : pressed ? 0.72 : 1,
                })}
              >
                {scanning ? (
                  <Spinner size={13} color={palette.text} />
                ) : (
                  <RefreshCw size={13} color={palette.text} strokeWidth={1.8} />
                )}
                <Text
                  style={{
                    color: palette.text,
                    fontSize: 12,
                    fontWeight: '500',
                  }}
                >
                  {scanning ? 'Scanning' : 'Scan again'}
                </Text>
              </Pressable>
            </View>

            {scanning && speakers.length === 0 ? (
              <View style={{ alignItems: 'center', paddingVertical: 18, gap: 10 }}>
                <ScanningPulse palette={palette} />
                <View style={{ alignItems: 'center', gap: 4 }}>
                  <Text style={{ color: palette.text, fontSize: 15, fontWeight: '600' }}>
                    Searching your Wi-Fi…
                  </Text>
                  <Text
                    style={{
                      color: palette.muted,
                      fontSize: 13,
                      lineHeight: 19,
                      textAlign: 'center',
                    }}
                  >
                    Listening for Sonos speakers on this network
                  </Text>
                </View>
              </View>
            ) : null}

            {speakers.length > 0 ? (
              <View style={{ gap: 8 }}>
                {speakers.map((speaker) => {
                  const isCurrent = currentSpeakerId === speaker.id;
                  return (
                    <Pressable
                      key={speaker.id}
                      accessibilityRole="button"
                      accessibilityLabel={`Connect to ${speaker.name}`}
                      disabled={connecting}
                      onPress={() => {
                        onSelect(speaker);
                        onClose();
                      }}
                      style={({ pressed }) => ({
                        backgroundColor: isCurrent ? palette.subtleSurface : palette.surface,
                        borderWidth: 1,
                        borderColor: isCurrent ? palette.text : palette.border,
                        padding: 12,
                        borderRadius: radius.sm,
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 12,
                        opacity: pressed ? 0.72 : 1,
                      })}
                    >
                      <View
                        style={{
                          width: 40,
                          height: 40,
                          borderRadius: radius.sm,
                          backgroundColor: isCurrent ? palette.accent : palette.secondary,
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}
                      >
                        <SpeakerIcon
                          size={18}
                          color={isCurrent ? palette.accentFg : palette.text}
                          strokeWidth={1.7}
                        />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text
                          numberOfLines={1}
                          style={{ color: palette.text, fontSize: 15, fontWeight: '600' }}
                        >
                          {speaker.name}
                        </Text>
                        <Text
                          numberOfLines={1}
                          style={{
                            color: palette.muted,
                            fontSize: 12,
                            marginTop: 2,
                            fontVariant: ['tabular-nums'],
                          }}
                        >
                          {speaker.model} · {speakerHost(speaker.origin)}
                        </Text>
                      </View>
                      {isCurrent ? (
                        <View
                          style={{
                            flexDirection: 'row',
                            alignItems: 'center',
                            gap: 4,
                            backgroundColor: palette.accent,
                            borderRadius: radius.xs,
                            paddingHorizontal: 8,
                            paddingVertical: 4,
                          }}
                        >
                          <Check size={12} color={palette.accentFg} strokeWidth={2.2} />
                          <Text
                            style={{ color: palette.accentFg, fontSize: 11, fontWeight: '600' }}
                          >
                            Active
                          </Text>
                        </View>
                      ) : (
                        <ChevronRight size={18} strokeWidth={1.7} color={palette.muted} />
                      )}
                    </Pressable>
                  );
                })}
                {scanning ? (
                  <View
                    className="flex-row items-center justify-center gap-2"
                    style={{ paddingTop: 4 }}
                  >
                    <Spinner size={13} color={palette.muted} />
                    <Text style={{ color: palette.muted, fontSize: 12 }}>
                      Checking for more speakers…
                    </Text>
                  </View>
                ) : null}
              </View>
            ) : null}

            {!scanning && searched && speakers.length === 0 && !error ? (
              <View style={{ alignItems: 'center', paddingVertical: 12, gap: 10 }}>
                <View
                  style={{
                    width: 44,
                    height: 44,
                    borderRadius: radius.sm,
                    backgroundColor: palette.secondary,
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <WifiOff size={20} strokeWidth={1.7} color={palette.muted} />
                </View>
                <Text
                  style={{
                    color: palette.text,
                    fontSize: 15,
                    fontWeight: '600',
                    textAlign: 'center',
                  }}
                >
                  No speakers found yet
                </Text>
                <Text
                  style={{
                    color: palette.muted,
                    fontSize: 13,
                    lineHeight: 20,
                    textAlign: 'center',
                  }}
                >
                  No speakers found yet. Check that Sonos is powered on, then try again or enter its
                  IP address below.
                </Text>
                <View style={{ width: '100%', marginTop: 4 }}>
                  <Button
                    title="Scan again"
                    disabled={connecting}
                    palette={palette}
                    onPress={() => void scan()}
                  />
                </View>
              </View>
            ) : null}

            {error ? <Notice palette={palette}>{error}</Notice> : null}
          </View>

          <View
            style={{
              backgroundColor: palette.surface,
              borderRadius: radius.md,
              borderWidth: 1,
              borderColor: palette.border,
              marginTop: 14,
              overflow: 'hidden',
            }}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Connect by IP address"
              accessibilityState={{ expanded: manualOpen }}
              onPress={() => setManualOpen((open) => !open)}
              style={({ pressed }) => ({
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: 16,
                gap: 12,
                opacity: pressed ? 0.72 : 1,
              })}
            >
              <View className="flex-row items-center gap-3" style={{ flex: 1 }}>
                <View
                  style={{
                    width: 34,
                    height: 34,
                    borderRadius: radius.sm,
                    backgroundColor: palette.secondary,
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <Wifi size={16} strokeWidth={1.7} color={palette.text} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={{ color: palette.text, fontSize: 15, fontWeight: '600' }}>
                    Connect by IP address
                  </Text>
                  <Text style={{ color: palette.muted, fontSize: 12, marginTop: 2 }}>
                    Enter your speaker’s local IP manually
                  </Text>
                </View>
              </View>
              {manualOpen ? (
                <ChevronUp size={18} strokeWidth={1.7} color={palette.muted} />
              ) : (
                <ChevronDown size={18} strokeWidth={1.7} color={palette.muted} />
              )}
            </Pressable>

            {manualOpen ? (
              <View
                style={{
                  borderTopWidth: 1,
                  borderColor: palette.border,
                  padding: 16,
                  paddingTop: 14,
                  gap: 12,
                }}
              >
                <Text style={{ color: palette.muted, fontSize: 13, lineHeight: 20 }}>
                  Find the speaker’s IP in the Sonos app under Settings → Manage → About Your
                  System.
                </Text>
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    backgroundColor: palette.subtleSurface,
                    borderRadius: radius.sm,
                    borderWidth: 1,
                    borderColor: palette.borderStrong,
                    paddingHorizontal: 12,
                  }}
                >
                  <TextInput
                    accessibilityLabel="Speaker IP address"
                    placeholder="192.168.1.50"
                    placeholderTextColor={palette.subtle}
                    value={address}
                    onChangeText={setAddress}
                    onSubmitEditing={() => void submitAddress()}
                    autoCapitalize="none"
                    autoCorrect={false}
                    keyboardType="decimal-pad"
                    returnKeyType="go"
                    style={{
                      flex: 1,
                      color: palette.text,
                      paddingVertical: 12,
                      fontSize: 15,
                      fontVariant: ['tabular-nums'],
                    }}
                  />
                  {address.length > 0 ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Clear IP address"
                      onPress={() => setAddress('')}
                      style={{ padding: 6 }}
                    >
                      <X size={15} color={palette.muted} />
                    </Pressable>
                  ) : null}
                </View>
                <Button
                  title={connecting ? 'Connecting…' : 'Connect to speaker'}
                  busy={connecting}
                  disabled={!address.trim()}
                  secondary={speakers.length > 0}
                  palette={palette}
                  onPress={() => void submitAddress()}
                />
                {connectionError ? <Notice palette={palette}>{connectionError}</Notice> : null}
              </View>
            ) : null}
          </View>

          <Text
            style={{
              color: palette.subtle,
              fontSize: 12,
              lineHeight: 19,
              marginTop: 18,
              paddingHorizontal: 2,
            }}
          >
            Local control requires Sonos UPnP access. You can review this in the Sonos app’s Privacy
            & Security settings.
          </Text>
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
}
