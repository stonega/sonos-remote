import { LinearGradient } from 'expo-linear-gradient';
import { AudioLines } from 'lucide-react-native';
import { useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';
import type { Palette } from './theme';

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
  return (
    <View
      style={{ width: size, height: size, borderRadius: 30, overflow: 'hidden' }}
      accessible
      accessibilityLabel="Album artwork"
    >
      <LinearGradient colors={palette.art} style={StyleSheet.absoluteFill} />
      <Svg width="100%" height="100%" viewBox="0 0 300 300" style={StyleSheet.absoluteFill}>
        <Circle cx="221" cy="85" r="50" fill="#F5E9B9" opacity={0.8} />
        <Path d="M-10 208 Q80 75 180 180 T330 130 V310 H-10Z" fill="#729A7C" opacity={0.7} />
        <Path d="M-20 258 Q85 132 203 237 T330 190 V310 H-20Z" fill="#456E5C" opacity={0.8} />
        <Path d="M-20 294 Q120 202 214 283 T330 248 V310 H-20Z" fill="#31574B" />
      </Svg>
      <View style={{ position: 'absolute', top: 20, left: 20, opacity: 0.7 }}>
        <AudioLines color="#294C3D" size={28} strokeWidth={1.5} />
      </View>
      {uri && uri !== failedUri ? (
        <Image
          source={{ uri }}
          style={StyleSheet.absoluteFill}
          resizeMode="cover"
          onError={() => setFailedUri(uri)}
        />
      ) : null}
    </View>
  );
}
