import { Check, ChevronRight, X } from 'lucide-react-native';
import { Alert, Modal, Pressable, ScrollView, Switch, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { ThemePreference } from '../player/useRemote';
import type { Speaker } from '../sonos/types';
import { IconButton } from './Controls';
import { type Palette, radius } from './theme';

const THEME_OPTIONS: { value: ThemePreference; label: string }[] = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'system', label: 'Follow phone settings' },
];

export function SettingsSheet({
  visible,
  onClose,
  palette,
  keepAwake,
  mediaNotification,
  theme,
  onAwakeChange,
  onMediaNotificationChange,
  onThemeChange,
  speaker,
  onChangeSpeaker,
  onForget,
}: {
  visible: boolean;
  onClose: () => void;
  palette: Palette;
  keepAwake: boolean;
  mediaNotification: boolean;
  theme: ThemePreference;
  onAwakeChange: (value: boolean) => void;
  onMediaNotificationChange: (value: boolean) => void;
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
          paddingHorizontal: 22,
          paddingTop: insets.top + 10,
          paddingBottom: insets.bottom + 32,
        }}
      >
        <View
          className="flex-row items-center justify-between"
          style={{
            paddingBottom: 14,
            borderBottomWidth: 1,
            borderBottomColor: palette.border,
            marginBottom: 22,
          }}
        >
          <Text
            style={{
              color: palette.text,
              fontSize: 22,
              fontWeight: '600',
              letterSpacing: -0.4,
            }}
          >
            Settings
          </Text>
          <IconButton
            icon={X}
            label="Close settings"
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
            fontSize: 11,
            fontWeight: '600',
            letterSpacing: 1.4,
            marginBottom: 10,
          }}
        >
          DISPLAY & PLAYBACK
        </Text>
        <View
          style={{
            backgroundColor: palette.surface,
            borderRadius: radius.md,
            borderWidth: 1,
            borderColor: palette.border,
            paddingHorizontal: 16,
            paddingVertical: 14,
          }}
        >
          <View className="flex-row items-center justify-between gap-4">
            <View style={{ flex: 1 }}>
              <Text style={{ color: palette.text, fontSize: 15, fontWeight: '600' }}>
                Keep screen awake
              </Text>
              <Text style={{ color: palette.muted, fontSize: 13, marginTop: 4, lineHeight: 19 }}>
                Keep the display on during playback while this app is open.
              </Text>
            </View>
            <Switch
              accessibilityLabel="Keep screen on during playback"
              value={keepAwake}
              onValueChange={onAwakeChange}
              trackColor={{ false: palette.switchTrackOff, true: palette.switchTrackOn }}
              thumbColor={keepAwake ? palette.switchThumbOn : palette.switchThumbOff}
            />
          </View>
          <View
            style={{
              height: 1,
              backgroundColor: palette.border,
              marginVertical: 14,
            }}
          />
          <View className="flex-row items-center justify-between gap-4">
            <View style={{ flex: 1 }}>
              <Text style={{ color: palette.text, fontSize: 15, fontWeight: '600' }}>
                Notification media player
              </Text>
              <Text style={{ color: palette.muted, fontSize: 13, marginTop: 4, lineHeight: 19 }}>
                Show artwork, progress, and playback controls in the notification shade and lock
                screen.
              </Text>
            </View>
            <Switch
              accessibilityLabel="Show notification media controls"
              value={mediaNotification}
              onValueChange={onMediaNotificationChange}
              trackColor={{ false: palette.switchTrackOff, true: palette.switchTrackOn }}
              thumbColor={mediaNotification ? palette.switchThumbOn : palette.switchThumbOff}
            />
          </View>
        </View>

        <Text
          style={{
            color: palette.muted,
            fontSize: 11,
            fontWeight: '600',
            letterSpacing: 1.4,
            marginTop: 24,
            marginBottom: 10,
          }}
        >
          APPEARANCE
        </Text>
        <View
          style={{
            backgroundColor: palette.surface,
            borderRadius: radius.md,
            borderWidth: 1,
            borderColor: palette.border,
            overflow: 'hidden',
          }}
        >
          {THEME_OPTIONS.map((option, index) => {
            const selected = option.value === theme;
            return (
              <Pressable
                key={option.value}
                accessibilityRole="radio"
                accessibilityLabel={`${option.value} theme`}
                accessibilityState={{ checked: selected }}
                onPress={() => onThemeChange(option.value)}
                style={({ pressed }) => ({
                  minHeight: 48,
                  paddingHorizontal: 16,
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  backgroundColor: pressed ? palette.secondary : palette.surface,
                  borderTopWidth: index > 0 ? 1 : 0,
                  borderTopColor: palette.border,
                })}
              >
                <Text
                  style={{
                    color: palette.text,
                    fontSize: 15,
                    fontWeight: selected ? '600' : '400',
                  }}
                >
                  {option.label}
                </Text>
                {selected ? <Check size={17} strokeWidth={2} color={palette.text} /> : null}
              </Pressable>
            );
          })}
        </View>

        <Text
          style={{
            color: palette.muted,
            fontSize: 11,
            fontWeight: '600',
            letterSpacing: 1.4,
            marginTop: 24,
            marginBottom: 10,
          }}
        >
          SPEAKER
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Change speaker"
          onPress={onChangeSpeaker}
          style={({ pressed }) => ({
            backgroundColor: pressed ? palette.secondary : palette.surface,
            borderRadius: radius.md,
            borderWidth: 1,
            borderColor: palette.border,
            paddingHorizontal: 16,
            paddingVertical: 14,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 12,
          })}
        >
          <View style={{ flex: 1 }}>
            <Text style={{ color: palette.text, fontSize: 15, fontWeight: '600' }}>
              {speaker?.name || 'Choose a speaker'}
            </Text>
            <Text style={{ color: palette.muted, fontSize: 13, marginTop: 3 }}>
              {speaker?.model || 'Connect over home Wi-Fi'}
            </Text>
          </View>
          <ChevronRight size={18} strokeWidth={1.7} color={palette.muted} />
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
            style={({ pressed }) => ({
              marginTop: 12,
              minHeight: 46,
              borderRadius: radius.sm,
              borderWidth: 1,
              borderColor: palette.dangerBorder,
              backgroundColor: pressed ? palette.dangerBg : palette.surface,
              alignItems: 'center',
              justifyContent: 'center',
            })}
          >
            <Text style={{ color: palette.danger, fontSize: 14, fontWeight: '500' }}>
              Forget this speaker
            </Text>
          </Pressable>
        ) : null}

        <Text style={{ color: palette.subtle, fontSize: 12, lineHeight: 19, marginTop: 28 }}>
          Sonos Remote · 1.0.0{'\n'}An independent local controller. Not affiliated with Sonos.
        </Text>
      </ScrollView>
    </Modal>
  );
}
