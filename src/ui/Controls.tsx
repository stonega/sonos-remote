import type { LucideIcon } from 'lucide-react-native';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import type { Palette } from './theme';

export function IconButton({
  icon: Icon,
  label,
  onPress,
  palette,
  disabled = false,
  filled = false,
  size = 48,
}: {
  icon: LucideIcon;
  label: string;
  onPress: () => void;
  palette: Palette;
  disabled?: boolean;
  filled?: boolean;
  size?: number;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        width: size,
        height: size,
        borderRadius: size * 0.36,
        backgroundColor: filled ? palette.accent : 'transparent',
        alignItems: 'center',
        justifyContent: 'center',
        opacity: disabled ? 0.3 : pressed ? 0.6 : 1,
      })}
    >
      <Icon
        size={size > 60 ? 32 : 23}
        strokeWidth={1.8}
        color={filled ? '#263D2C' : palette.text}
        fill={filled && (label === 'Play' || label === 'Pause') ? '#263D2C' : 'none'}
      />
    </Pressable>
  );
}

export function Button({
  title,
  onPress,
  palette,
  busy = false,
  secondary = false,
  disabled = false,
}: {
  title: string;
  onPress: () => void;
  palette: Palette;
  busy?: boolean;
  secondary?: boolean;
  disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityState={{ disabled: busy || disabled, busy }}
      disabled={busy || disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 54,
        borderRadius: 20,
        paddingHorizontal: 22,
        backgroundColor: secondary ? palette.secondary : palette.accent,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: busy || disabled ? 0.6 : pressed ? 0.75 : 1,
      })}
    >
      {busy ? (
        <ActivityIndicator color={secondary ? palette.text : '#263D2C'} />
      ) : (
        <Text
          style={{ color: secondary ? palette.text : '#263D2C', fontSize: 16, fontWeight: '600' }}
        >
          {title}
        </Text>
      )}
    </Pressable>
  );
}

export function Notice({ children, palette }: { children: string; palette: Palette }) {
  return (
    <View
      accessibilityRole="alert"
      style={{ padding: 16, borderRadius: 18, backgroundColor: palette.dangerBg }}
    >
      <Text style={{ color: palette.danger, fontSize: 14, lineHeight: 21 }}>{children}</Text>
    </View>
  );
}
