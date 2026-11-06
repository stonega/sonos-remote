import { Check, ChevronRight, Moon, Sun, X } from 'lucide-react-native';
import { Alert, Modal, Pressable, ScrollView, Switch, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { ThemePreference } from '../player/useRemote';
import type { Speaker } from '../sonos/types';
import { IconButton } from './Controls';
import type { Palette } from './theme';

export function SettingsSheet({
  visible,
  onClose,
  palette,
  keepAwake,
  theme,
  onAwakeChange,
  onThemeChange,
  speaker,
  onChangeSpeaker,
  onForget,
}: {
  visible: boolean;
  onClose: () => void;
  palette: Palette;
  keepAwake: boolean;
  theme: ThemePreference;
  onAwakeChange: (value: boolean) => void;
  onThemeChange: (theme: ThemePreference) => void;
  speaker: Speaker | null;
  onChangeSpeaker: () => void;
  onForget: () => void;
}) {
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} onRequestClose={onClose} animationType="slide">
      <ScrollView
        style={{ backgroundColor: palette.background }}
        contentContainerStyle={{
          padding: 24,
          paddingTop: insets.top + 12,
          paddingBottom: insets.bottom + 32,
        }}
      >
        <View className="flex-row items-center justify-between" style={{ marginBottom: 26 }}>
          <Text style={{ color: palette.text, fontSize: 30, fontWeight: '600' }}>
            Make it yours.
          </Text>
          <IconButton icon={X} label="Close settings" onPress={onClose} palette={palette} />
        </View>
        <Text style={{ color: palette.muted, fontSize: 12, letterSpacing: 2, marginBottom: 12 }}>
          DISPLAY
        </Text>
        <View style={{ backgroundColor: palette.surface, borderRadius: 24, padding: 20 }}>
          <View className="flex-row items-center justify-between gap-4">
            <View style={{ flex: 1 }}>
              <Text style={{ color: palette.text, fontSize: 17, fontWeight: '600' }}>
                Stay with the music
              </Text>
              <Text style={{ color: palette.muted, marginTop: 8, lineHeight: 22 }}>
                Keep the screen on during playback while this app is open.
              </Text>
            </View>
            <Switch
              accessibilityLabel="Keep screen on during playback"
              value={keepAwake}
              onValueChange={onAwakeChange}
              trackColor={{ false: palette.border, true: '#8DAD7E' }}
              thumbColor={keepAwake ? '#D4EDC0' : palette.muted}
            />
          </View>
        </View>
        <View
          style={{ backgroundColor: palette.surface, borderRadius: 24, padding: 20, marginTop: 16 }}
        >
          <View className="flex-row items-center gap-2">
            <Sun size={18} color={palette.text} />
            <Text style={{ color: palette.text, fontSize: 17, fontWeight: '600' }}>Appearance</Text>
            <Moon size={16} color={palette.muted} />
          </View>
          {(['system', 'light', 'dark'] as const).map((value) => (
            <Pressable
              key={value}
              accessibilityRole="radio"
              accessibilityLabel={`${value} theme`}
              accessibilityState={{ checked: value === theme }}
              onPress={() => onThemeChange(value)}
              style={{
                minHeight: 52,
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
              }}
            >
              <Text style={{ color: palette.text, fontSize: 16 }}>
                {value === 'system'
                  ? 'Follow phone settings'
                  : value === 'light'
                    ? 'Light'
                    : 'Dark'}
              </Text>
              {value === theme ? <Check size={20} color={palette.accentStrong} /> : null}
            </Pressable>
          ))}
        </View>
        <Text
          style={{
            color: palette.muted,
            fontSize: 12,
            letterSpacing: 2,
            marginTop: 32,
            marginBottom: 12,
          }}
        >
          YOUR SPEAKER
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Change speaker"
          onPress={onChangeSpeaker}
          style={{
            backgroundColor: palette.surface,
            borderRadius: 24,
            padding: 20,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 16,
          }}
        >
          <View style={{ flex: 1 }}>
            <Text style={{ color: palette.text, fontSize: 18, fontWeight: '600' }}>
              {speaker?.name || 'Choose a speaker'}
            </Text>
            <Text style={{ color: palette.muted, marginTop: 6 }}>
              {speaker?.model || 'Connect over home Wi-Fi'}
            </Text>
          </View>
          <ChevronRight size={22} color={palette.muted} />
        </Pressable>
        {speaker ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Forget this speaker"
            onPress={() =>
              Alert.alert('Forget this speaker?', 'You can connect to it again at any time.', [
                { text: 'Cancel', style: 'cancel' },
                { text: 'Forget', style: 'destructive', onPress: onForget },
              ])
            }
            style={{ paddingVertical: 20, alignItems: 'center' }}
          >
            <Text style={{ color: palette.danger, fontSize: 15 }}>Forget this speaker</Text>
          </Pressable>
        ) : null}
        <Text style={{ color: palette.muted, fontSize: 13, lineHeight: 21, marginTop: 32 }}>
          Sonos Remote · 1.0.0{'\n'}Made for a little more music at home.{'\n\n'}An independent
          controller. Not affiliated with Sonos.
        </Text>
      </ScrollView>
    </Modal>
  );
}
