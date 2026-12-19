import { LinearGradient } from 'expo-linear-gradient';
import { useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import { type Palette, radius } from './theme';

export function Artwork({
  uri,
  palette,
  size = 270,
}: {
  uri: string | null;
  palette: Palette;
  size?: number;
}) {
  const [failedUri, setFailedUri] = useState<string | null>(null);
  const showImage = Boolean(uri && uri !== failedUri);

  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: radius.sm,
        overflow: 'hidden',
        backgroundColor: palette.secondary,
      }}
      accessible
      accessibilityLabel="Album artwork"
    >
      <LinearGradient colors={palette.artBg} style={StyleSheet.absoluteFill} />
      <Svg width="100%" height="100%" viewBox="0 0 300 300" style={StyleSheet.absoluteFill}>
        <Circle cx="150" cy="150" r="118" fill="none" stroke={palette.artLine} strokeWidth="0.9" />
        <Circle
          cx="150"
          cy="150"
          r="94"
          fill="none"
          stroke={palette.artLine}
          strokeWidth="0.8"
          opacity={0.85}
        />
        <Circle
          cx="150"
          cy="150"
          r="70"
          fill="none"
          stroke={palette.artLine}
          strokeWidth="0.8"
          opacity={0.7}
        />
        <Circle cx="150" cy="150" r="46" fill="none" stroke={palette.artLine} strokeWidth="0.9" />
        <Circle cx="150" cy="150" r="12" fill="none" stroke={palette.artCenter} strokeWidth="1.1" />
        <Circle cx="150" cy="150" r="3" fill={palette.artCenter} />
      </Svg>
      {showImage && uri ? (
        <Image
          source={{ uri }}
          style={StyleSheet.absoluteFill}
          resizeMode="cover"
          onError={() => setFailedUri(uri)}
        />
      ) : null}
      <View
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          {
            borderRadius: radius.sm,
            borderWidth: 1,
            borderColor: palette.artworkBorder,
          },
        ]}
      />
    </View>
  );
}
