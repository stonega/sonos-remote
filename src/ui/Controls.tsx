import { LoaderCircle, type LucideIcon } from 'lucide-react-native';
import { useEffect, useRef } from 'react';
import { Animated, Easing, Pressable, Text, View } from 'react-native';
import { type Palette, radius } from './theme';

export function Spinner({
  color,
  size = 20,
  label,
}: {
  color: string;
  size?: number;
  label?: string;
}) {
  const rotation = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    rotation.setValue(0);
    const loop = Animated.loop(
      Animated.timing(rotation, {
        toValue: 1,
        duration: 900,
        easing: Easing.linear,
        useNativeDriver: true,
      }),
    );
    loop.start();
    return () => loop.stop();
  }, [rotation]);
  const rotate = rotation.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] });
  return (
    <Animated.View
      accessible={Boolean(label)}
      accessibilityLabel={label}
      style={{ width: size, height: size, transform: [{ rotate }] }}
    >
      <LoaderCircle size={size} color={color} strokeWidth={1.8} />
    </Animated.View>
  );
}

export function IconButton({
  icon: Icon,
  label,
  onPress,
  palette,
  disabled = false,
  filled = false,
  bordered = false,
  size = 44,
  iconSize,
}: {
  icon: LucideIcon;
  label: string;
  onPress: () => void;
  palette: Palette;
  disabled?: boolean;
  filled?: boolean;
  bordered?: boolean;
  size?: number;
  iconSize?: number;
}) {
  const computedIconSize = iconSize ?? (size >= 60 ? 26 : 20);
  const iconColor = filled ? palette.accentFg : palette.text;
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
        borderRadius: size >= 60 ? radius.md : radius.sm,
        backgroundColor: filled
          ? palette.accent
          : bordered
            ? palette.surface
            : pressed
              ? palette.secondary
              : 'transparent',
        borderWidth: bordered ? 1 : 0,
        borderColor: bordered ? palette.border : 'transparent',
        alignItems: 'center',
        justifyContent: 'center',
        opacity: disabled ? 0.28 : pressed ? 0.72 : 1,
      })}
    >
      <Icon
        size={computedIconSize}
        strokeWidth={1.7}
        color={iconColor}
        fill={
          filled && (label === 'Play' || label === 'Pause' || label === 'Stop') ? iconColor : 'none'
        }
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
  const foreground = secondary ? palette.text : palette.accentFg;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityState={{ disabled: busy || disabled, busy }}
      disabled={busy || disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 48,
        borderRadius: radius.sm,
        paddingHorizontal: 20,
        backgroundColor: secondary ? palette.surface : palette.accent,
        borderWidth: secondary ? 1 : 0,
        borderColor: secondary ? palette.borderStrong : 'transparent',
        alignItems: 'center',
        justifyContent: 'center',
        opacity: busy || disabled ? 0.45 : pressed ? 0.78 : 1,
      })}
    >
      <View
        style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10 }}
      >
        {busy ? <Spinner size={16} color={foreground} /> : null}
        <Text
          style={{
            color: foreground,
            fontSize: 15,
            fontWeight: '500',
            letterSpacing: 0.1,
          }}
        >
          {title}
        </Text>
      </View>
    </Pressable>
  );
}

export function Notice({ children, palette }: { children: string; palette: Palette }) {
  return (
    <View
      accessibilityRole="alert"
      style={{
        paddingVertical: 12,
        paddingHorizontal: 14,
        borderRadius: radius.sm,
        backgroundColor: palette.dangerBg,
        borderWidth: 1,
        borderColor: palette.dangerBorder,
      }}
    >
      <Text style={{ color: palette.danger, fontSize: 13, lineHeight: 20 }}>{children}</Text>
    </View>
  );
}
