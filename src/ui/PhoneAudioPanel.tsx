import { LinearGradient } from 'expo-linear-gradient';
import { Cast, ChevronRight, Globe, Music, Square, VolumeX } from 'lucide-react-native';
import { Pressable, Text, View } from 'react-native';
import type { LocalMediaStatus, WebCastState } from '../../modules/sonos-network';
import { ContourWaveBg } from './ContourWaveBg';
import { Notice } from './Controls';
import type { Palette } from './theme';

export function PhoneAudioPanel({
  palette,
  connected,
  busy,
  status,
  webState,
  notice,
  error,
  onClearError,
  onOpenWeb,
  onStopWeb,
  onOpenLibrary,
  onToggleCast,
  onStopService,
}: {
  palette: Palette;
  connected: boolean;
  busy: boolean;
  status: LocalMediaStatus;
  webState: WebCastState;
  notice: string | null;
  error: string | null;
  onClearError: () => void;
  onOpenWeb: () => void;
  onStopWeb: () => void;
  onOpenLibrary: () => void;
  onToggleCast: () => void;
  onStopService: () => void;
}) {
  const isLight = palette.status === 'dark';
  const webLive = status.webCasting;
  const castLive = status.casting && !webLive;
  const localActive = status.running && !webLive && !castLive;

  // Unified visual language for all 3 cards:
  // - Inactive: calm neutral surface (light off-white in light mode, matte charcoal in dark mode)
  // - Active: high-contrast inverted surface + full-card animated topographic contour waves
  const inactiveBg = isLight ? '#F5F5F7' : '#161618';
  const inactiveBorder = isLight ? '#E9E9EC' : '#262629';
  const inactiveIconBg = isLight ? '#FFFFFF' : '#232327';
  const inactiveIconBorder = isLight ? 'rgba(17,17,17,0.06)' : 'rgba(255,255,255,0.08)';
  const inactiveChipBg = isLight ? 'rgba(17,17,17,0.06)' : 'rgba(255,255,255,0.09)';

  const activeGradient: readonly [string, string] = isLight
    ? ['#1D1D1F', '#111113']
    : ['#F5F5F7', '#E6E6EA'];
  const activeBorder = palette.statusOk;
  const activeTitleColor = isLight ? '#FFFFFF' : '#0D0D0D';
  const activeSubColor = isLight ? 'rgba(255,255,255,0.7)' : 'rgba(13,13,13,0.68)';
  const activeIconBg = isLight ? 'rgba(255,255,255,0.14)' : 'rgba(13,13,13,0.12)';
  const activePillBg = isLight ? 'rgba(255,255,255,0.16)' : 'rgba(13,13,13,0.12)';
  const activeLiveBg = isLight ? 'rgba(74, 222, 128, 0.18)' : 'rgba(22, 163, 74, 0.14)';
  const activeLiveDot = isLight ? '#4ADE80' : '#16A34A';
  const activeContourTone: 'dark' | 'light' = isLight ? 'dark' : 'light';

  return (
    <View style={{ marginTop: 18, gap: 10 }}>
      <View className="flex-row items-center justify-between" style={{ paddingHorizontal: 2 }}>
        <Text
          style={{
            color: palette.subtle,
            fontSize: 11,
            fontWeight: '600',
            letterSpacing: 1.4,
          }}
        >
          PHONE AUDIO
        </Text>
        {webLive || castLive ? (
          <View className="flex-row items-center gap-1.5">
            <View
              style={{
                width: 6,
                height: 6,
                borderRadius: 3,
                backgroundColor: palette.statusOk,
              }}
            />
            <Text style={{ color: palette.statusOk, fontSize: 11, fontWeight: '600' }}>
              {webLive ? 'Web live' : 'Casting live'}
            </Text>
          </View>
        ) : localActive ? (
          <View className="flex-row items-center gap-2">
            <Text style={{ color: palette.muted, fontSize: 11 }}>Server active</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Stop local music server"
              onPress={onStopService}
              hitSlop={8}
            >
              <Text style={{ color: palette.danger, fontSize: 11, fontWeight: '600' }}>Stop</Text>
            </Pressable>
          </View>
        ) : null}
      </View>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Open built-in YouTube and web audio player"
        disabled={(!connected && !webLive) || busy}
        onPress={onOpenWeb}
        style={({ pressed }) => ({
          borderRadius: 16,
          overflow: 'hidden',
          borderWidth: 1,
          borderColor: webLive ? activeBorder : inactiveBorder,
          backgroundColor: webLive ? activeGradient[0] : inactiveBg,
          opacity: (!connected && !webLive) || busy ? 0.45 : pressed ? 0.88 : 1,
          transform: [{ scale: pressed ? 0.99 : 1 }],
        })}
      >
        <LinearGradient
          colors={webLive ? activeGradient : [inactiveBg, inactiveBg]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={{
            paddingHorizontal: 14,
            paddingVertical: 14,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 12,
          }}
        >
          <ContourWaveBg active={webLive} tone={activeContourTone} />

          <View
            style={{
              width: 40,
              height: 40,
              borderRadius: 12,
              backgroundColor: webLive ? activeIconBg : inactiveIconBg,
              borderWidth: webLive ? 0 : 1,
              borderColor: inactiveIconBorder,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Globe size={19} strokeWidth={1.8} color={webLive ? activeTitleColor : palette.text} />
          </View>

          <View style={{ flex: 1, gap: 3 }}>
            <View className="flex-row items-center gap-2">
              <Text
                numberOfLines={1}
                style={{
                  color: webLive ? activeTitleColor : palette.text,
                  fontSize: 15,
                  fontWeight: '600',
                  letterSpacing: -0.2,
                }}
              >
                YouTube & Web
              </Text>
              {webLive ? (
                <View
                  className="flex-row items-center gap-1"
                  style={{
                    backgroundColor: activeLiveBg,
                    borderRadius: 999,
                    paddingHorizontal: 7,
                    paddingVertical: 2,
                  }}
                >
                  <View
                    style={{
                      width: 5,
                      height: 5,
                      borderRadius: 2.5,
                      backgroundColor: activeLiveDot,
                    }}
                  />
                  <Text style={{ color: activeLiveDot, fontSize: 10, fontWeight: '700' }}>
                    LIVE
                  </Text>
                </View>
              ) : (
                <View
                  className="flex-row items-center gap-1"
                  style={{
                    backgroundColor: inactiveChipBg,
                    borderRadius: 999,
                    paddingHorizontal: 7,
                    paddingVertical: 2,
                  }}
                >
                  <VolumeX size={10} strokeWidth={2} color={palette.muted} />
                  <Text style={{ color: palette.muted, fontSize: 10, fontWeight: '500' }}>
                    Silent phone
                  </Text>
                </View>
              )}
            </View>
            <Text
              numberOfLines={1}
              style={{ color: webLive ? activeSubColor : palette.muted, fontSize: 12 }}
            >
              {webLive
                ? webState.title || 'Playing on Sonos · Phone muted'
                : 'YouTube, Bilibili, SoundCloud'}
            </Text>
          </View>

          {webLive ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Stop web audio cast"
              onPress={(event) => {
                event.stopPropagation();
                onStopWeb();
              }}
              hitSlop={6}
              style={({ pressed }) => ({
                flexDirection: 'row',
                alignItems: 'center',
                gap: 5,
                backgroundColor: activePillBg,
                borderRadius: 999,
                paddingHorizontal: 10,
                paddingVertical: 6,
                opacity: pressed ? 0.7 : 1,
              })}
            >
              <Square size={10} color={activeTitleColor} fill={activeTitleColor} />
              <Text style={{ color: activeTitleColor, fontSize: 11, fontWeight: '600' }}>Stop</Text>
            </Pressable>
          ) : (
            <View
              style={{
                width: 28,
                height: 28,
                borderRadius: 14,
                backgroundColor: inactiveChipBg,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <ChevronRight size={15} strokeWidth={2} color={palette.subtle} />
            </View>
          )}
        </LinearGradient>
      </Pressable>

      <View className="flex-row gap-2.5">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Browse phone music"
          disabled={(!connected && !localActive) || busy}
          onPress={onOpenLibrary}
          style={({ pressed }) => ({
            flex: 1,
            borderWidth: 1,
            borderColor: localActive ? activeBorder : inactiveBorder,
            backgroundColor: localActive ? activeGradient[0] : inactiveBg,
            borderRadius: 14,
            overflow: 'hidden',
            opacity: (!connected && !localActive) || busy ? 0.45 : pressed ? 0.78 : 1,
            transform: [{ scale: pressed ? 0.985 : 1 }],
          })}
        >
          <LinearGradient
            colors={localActive ? activeGradient : [inactiveBg, inactiveBg]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={{ padding: 13, gap: 10 }}
          >
            <ContourWaveBg active={localActive} tone={activeContourTone} />

            <View className="flex-row items-center justify-between">
              <View
                style={{
                  width: 34,
                  height: 34,
                  borderRadius: 10,
                  backgroundColor: localActive ? activeIconBg : inactiveIconBg,
                  borderWidth: localActive ? 0 : 1,
                  borderColor: inactiveIconBorder,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Music
                  size={16}
                  strokeWidth={1.8}
                  color={localActive ? activeTitleColor : palette.text}
                />
              </View>
              {localActive ? (
                <View
                  style={{
                    width: 7,
                    height: 7,
                    borderRadius: 3.5,
                    backgroundColor: activeLiveDot,
                  }}
                />
              ) : (
                <ChevronRight size={14} strokeWidth={1.8} color={palette.subtle} />
              )}
            </View>
            <View style={{ gap: 2 }}>
              <Text
                numberOfLines={1}
                style={{
                  color: localActive ? activeTitleColor : palette.text,
                  fontSize: 14,
                  fontWeight: '600',
                  letterSpacing: -0.2,
                }}
              >
                Local music
              </Text>
              <Text
                numberOfLines={1}
                style={{ color: localActive ? activeSubColor : palette.muted, fontSize: 11 }}
              >
                {localActive ? 'Streaming in background' : 'Files on this phone'}
              </Text>
            </View>
          </LinearGradient>
        </Pressable>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel={castLive ? 'Stop casting phone audio' : 'Cast phone audio'}
          disabled={(!connected && !castLive) || busy}
          onPress={onToggleCast}
          style={({ pressed }) => ({
            flex: 1,
            borderWidth: 1,
            borderColor: castLive ? activeBorder : inactiveBorder,
            backgroundColor: castLive ? activeGradient[0] : inactiveBg,
            borderRadius: 14,
            overflow: 'hidden',
            opacity: (!connected && !castLive) || busy ? 0.45 : pressed ? 0.78 : 1,
            transform: [{ scale: pressed ? 0.985 : 1 }],
          })}
        >
          <LinearGradient
            colors={castLive ? activeGradient : [inactiveBg, inactiveBg]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={{ padding: 13, gap: 10 }}
          >
            <ContourWaveBg active={castLive} tone={activeContourTone} />

            <View className="flex-row items-center justify-between">
              <View
                style={{
                  width: 34,
                  height: 34,
                  borderRadius: 10,
                  backgroundColor: castLive ? activeIconBg : inactiveIconBg,
                  borderWidth: castLive ? 0 : 1,
                  borderColor: inactiveIconBorder,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Cast
                  size={16}
                  strokeWidth={1.8}
                  color={castLive ? activeTitleColor : palette.text}
                />
              </View>
              {castLive ? (
                <View
                  style={{
                    width: 7,
                    height: 7,
                    borderRadius: 3.5,
                    backgroundColor: activeLiveDot,
                  }}
                />
              ) : (
                <ChevronRight size={14} strokeWidth={1.8} color={palette.subtle} />
              )}
            </View>
            <View style={{ gap: 2 }}>
              <Text
                numberOfLines={1}
                style={{
                  color: castLive ? activeTitleColor : palette.text,
                  fontSize: 14,
                  fontWeight: '600',
                  letterSpacing: -0.2,
                }}
              >
                {castLive ? 'Stop cast' : 'Cast audio'}
              </Text>
              <Text
                numberOfLines={1}
                style={{
                  color: castLive ? activeSubColor : palette.muted,
                  fontSize: 11,
                }}
              >
                {castLive ? 'Phone muted · Tap to stop' : 'System playback'}
              </Text>
            </View>
          </LinearGradient>
        </Pressable>
      </View>

      {notice ? (
        <Text
          style={{
            color: palette.muted,
            fontSize: 12,
            fontWeight: '500',
            paddingHorizontal: 2,
          }}
        >
          {notice}
        </Text>
      ) : null}

      {error ? (
        <View style={{ gap: 6 }}>
          <Notice palette={palette}>{error}</Notice>
          <Pressable accessibilityRole="button" onPress={onClearError} style={{ padding: 6 }}>
            <Text style={{ color: palette.muted, textAlign: 'center', fontSize: 12 }}>Dismiss</Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}
