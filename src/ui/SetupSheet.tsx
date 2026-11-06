import { ArrowRight, Radio, Speaker as SpeakerIcon, Wifi, X } from 'lucide-react-native';
import { useState } from 'react';
import {
  ActivityIndicator,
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
import { Button, IconButton, Notice } from './Controls';
import type { Palette } from './theme';

export function SetupSheet({
  visible,
  onClose,
  palette,
  onSelect,
  onConnect,
  connecting,
  connectionError,
}: {
  visible: boolean;
  onClose: () => void;
  palette: Palette;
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
  const insets = useSafeAreaInsets();

  async function scan() {
    setScanning(true);
    setError(null);
    setSearched(false);
    try {
      setSpeakers(await discoverSpeakers());
      setSearched(true);
    } catch (error) {
      setError(message(error));
    } finally {
      setScanning(false);
    }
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
          contentContainerStyle={{ padding: 24, paddingBottom: Math.max(32, insets.bottom) }}
        >
          <View className="flex-row items-center justify-between" style={{ marginBottom: 36 }}>
            <Text style={{ color: palette.muted, fontSize: 13, letterSpacing: 2 }}>
              YOUR HOME, CONNECTED
            </Text>
            <IconButton icon={X} label="Close speaker setup" onPress={onClose} palette={palette} />
          </View>
          <View
            style={{
              width: 80,
              height: 80,
              borderRadius: 28,
              backgroundColor: palette.accent,
              alignItems: 'center',
              justifyContent: 'center',
              marginBottom: 24,
            }}
          >
            <Radio size={34} color="#31513B" strokeWidth={1.5} />
          </View>
          <Text style={{ color: palette.text, fontSize: 34, fontWeight: '600', letterSpacing: -1 }}>
            Meet your remote.
          </Text>
          <Text
            style={{
              color: palette.muted,
              fontSize: 16,
              lineHeight: 25,
              marginTop: 12,
              marginBottom: 28,
            }}
          >
            Connect to the same home Wi-Fi as your Sonos. We’ll find your speaker from here.
          </Text>
          <Button
            title={scanning ? 'Looking for Sonos…' : 'Find my Sonos'}
            busy={scanning}
            disabled={connecting}
            palette={palette}
            onPress={() => void scan()}
          />
          <View style={{ gap: 12, marginTop: 20 }}>
            {scanning ? (
              <View className="flex-row items-center justify-center gap-3" style={{ padding: 12 }}>
                <ActivityIndicator color={palette.accentStrong} />
                <Text style={{ color: palette.muted }}>Listening on your Wi-Fi…</Text>
              </View>
            ) : null}
            {speakers.map((speaker) => (
              <Pressable
                key={speaker.id}
                accessibilityRole="button"
                accessibilityLabel={`Connect to ${speaker.name}`}
                disabled={connecting}
                onPress={() => {
                  onSelect(speaker);
                  onClose();
                }}
                style={{
                  backgroundColor: palette.surface,
                  padding: 20,
                  borderRadius: 22,
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 16,
                }}
              >
                <SpeakerIcon size={26} color={palette.accentStrong} />
                <View style={{ flex: 1 }}>
                  <Text style={{ color: palette.text, fontSize: 18, fontWeight: '600' }}>
                    {speaker.name}
                  </Text>
                  <Text style={{ color: palette.muted, marginTop: 4 }}>{speaker.model}</Text>
                </View>
                <ArrowRight size={22} color={palette.muted} />
              </Pressable>
            ))}
            {searched && speakers.length === 0 ? (
              <Text style={{ color: palette.muted, lineHeight: 22 }}>
                No speakers found yet. Check that Sonos is powered on, then try again or enter its
                IP address below.
              </Text>
            ) : null}
            {error ? <Notice palette={palette}>{error}</Notice> : null}
          </View>
          <View
            style={{
              borderTopWidth: 1,
              borderColor: palette.border,
              marginTop: 32,
              paddingTop: 28,
            }}
          >
            <View className="flex-row items-center gap-2">
              <Wifi size={18} color={palette.muted} />
              <Text style={{ color: palette.text, fontSize: 16, fontWeight: '600' }}>
                Connect by IP address
              </Text>
            </View>
            <Text style={{ color: palette.muted, lineHeight: 22, marginTop: 10, marginBottom: 16 }}>
              Find the speaker’s IP in the Sonos app under Settings → Manage → About Your System.
            </Text>
            <TextInput
              accessibilityLabel="Speaker IP address"
              placeholder="192.168.1.50"
              placeholderTextColor={palette.muted}
              value={address}
              onChangeText={setAddress}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="decimal-pad"
              style={{
                color: palette.text,
                backgroundColor: palette.surface,
                borderRadius: 18,
                padding: 18,
                fontSize: 17,
                marginBottom: 12,
                borderWidth: 1,
                borderColor: palette.border,
              }}
            />
            <Button
              title="Connect to speaker"
              busy={connecting}
              disabled={!address.trim() || scanning}
              secondary
              palette={palette}
              onPress={() =>
                void onConnect(address).then((connected) => {
                  if (connected) onClose();
                })
              }
            />
            {connectionError ? (
              <View style={{ marginTop: 16 }}>
                <Notice palette={palette}>{connectionError}</Notice>
              </View>
            ) : null}
          </View>
          <Text style={{ color: palette.muted, fontSize: 12, lineHeight: 19, marginTop: 24 }}>
            Local control requires Sonos UPnP access. You can review this in the Sonos app’s Privacy
            & Security settings.
          </Text>
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
}
