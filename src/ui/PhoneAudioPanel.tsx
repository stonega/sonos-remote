import { LinearGradient } from 'expo-linear-gradient';
import { Cast, ChevronRight, Globe, Music, Square, VolumeX } from 'lucide-react-native';
import { Pressable, Text, View } from 'react-native';
import type { LocalMediaStatus, WebCastState } from '../../modules/sonos-network';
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
  const castLive = status.casting;
  const localActive = status.running && !webLive && !castLive;

  const heroGradient: readonly [string, string] = isLight
    ? ['#1D1D1F', '#111113']
    : ['#252528', '#17171A'];
  const heroBorder = isLight ? 'rgba(255,255,255,0.08)' : 'rgba(255,255,255,0.12)';
  const heroTitleColor = '#FFFFFF';
  const heroSubColor = 'rgba(255,255,255,0.64)';
  const heroBadgeBg = 'rgba(255,255,255,0.12)';
  const heroLiveDot = '#4ADE80';

  const tileBg = isLight ? '#F5F5F7' : '#161618';
  const tileBorder = isLight ? '#E9E9EC' : '#262629';
  const tileIconBg = isLight ? '#FFFFFF' : '#232327';
  const tileIconBorder = isLight ? 'rgba(17,17,17,0.06)' : 'rgba(255,255,255,0.08)';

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
        disabled={!connected || busy}
        onPress={onOpenWeb}
        style={({ pressed }) => ({
          borderRadius: 16,
          overflow: 'hidden',
          borderWidth: 1,
          borderColor: webLive ? palette.statusOk : heroBorder,
          opacity: !connected || busy ? 0.42 : pressed ? 0.88 : 1,
          transform: [{ scale: pressed ? 0.99 : 1 }],
        })}
      >
        <LinearGradient
          colors={heroGradient}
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
          <View
            style={{
              width: 40,
              height: 40,
              borderRadius: 12,
              backgroundColor: heroBadgeBg,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Globe size={19} strokeWidth={1.8} color={heroTitleColor} />
          </View>

          <View style={{ flex: 1, gap: 3 }}>
            <View className="flex-row items-center gap-2">
              <Text
                numberOfLines={1}
                style={{
                  color: heroTitleColor,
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
                    backgroundColor: 'rgba(74, 222, 128, 0.16)',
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
                      backgroundColor: heroLiveDot,
                    }}
                  />
                  <Text style={{ color: heroLiveDot, fontSize: 10, fontWeight: '700' }}>LIVE</Text>
                </View>
              ) : (
                <View
                  className="flex-row items-center gap-1"
                  style={{
                    backgroundColor: heroBadgeBg,
                    borderRadius: 999,
                    paddingHorizontal: 7,
                    paddingVertical: 2,
                  }}
                >
                  <VolumeX size={10} strokeWidth={2} color={heroSubColor} />
                  <Text style={{ color: heroSubColor, fontSize: 10, fontWeight: '500' }}>
                    Silent phone
                  </Text>
                </View>
              )}
            </View>
            <Text numberOfLines={1} style={{ color: heroSubColor, fontSize: 12 }}>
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
                backgroundColor: 'rgba(255,255,255,0.14)',
                borderRadius: 999,
                paddingHorizontal: 10,
                paddingVertical: 6,
                opacity: pressed ? 0.7 : 1,
              })}
            >
              <Square size={10} color={heroTitleColor} fill={heroTitleColor} />
              <Text style={{ color: heroTitleColor, fontSize: 11, fontWeight: '600' }}>Stop</Text>
            </Pressable>
          ) : (
            <View
              style={{
                width: 28,
                height: 28,
                borderRadius: 14,
                backgroundColor: heroBadgeBg,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <ChevronRight size={15} strokeWidth={2} color={heroTitleColor} />
            </View>
          )}
        </LinearGradient>
      </Pressable>

      <View className="flex-row gap-2.5">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Browse phone music"
          disabled={!connected || busy}
          onPress={onOpenLibrary}
          style={({ pressed }) => ({
            flex: 1,
            backgroundColor: tileBg,
            borderWidth: 1,
            borderColor: localActive ? palette.statusOk : tileBorder,
            borderRadius: 14,
            padding: 13,
            gap: 10,
            opacity: !connected || busy ? 0.42 : pressed ? 0.78 : 1,
            transform: [{ scale: pressed ? 0.985 : 1 }],
          })}
        >
          <View className="flex-row items-center justify-between">
            <View
              style={{
                width: 34,
                height: 34,
                borderRadius: 10,
                backgroundColor: tileIconBg,
                borderWidth: 1,
                borderColor: tileIconBorder,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Music size={16} strokeWidth={1.8} color={palette.text} />
            </View>
            {localActive ? (
              <View
                style={{
                  width: 7,
                  height: 7,
                  borderRadius: 3.5,
                  backgroundColor: palette.statusOk,
                }}
              />
            ) : (
              <ChevronRight size={14} strokeWidth={1.8} color={palette.subtle} />
            )}
          </View>
          <View style={{ gap: 2 }}>
            <Text
              numberOfLines={1}
              style={{ color: palette.text, fontSize: 14, fontWeight: '600', letterSpacing: -0.2 }}
            >
              Local music
            </Text>
            <Text numberOfLines={1} style={{ color: palette.muted, fontSize: 11 }}>
              {localActive ? 'Streaming in background' : 'Files on this phone'}
            </Text>
          </View>
        </Pressable>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel={castLive ? 'Stop casting phone audio' : 'Cast phone audio'}
          disabled={!connected || busy}
          onPress={onToggleCast}
          style={({ pressed }) => ({
            flex: 1,
            backgroundColor: castLive ? palette.accent : tileBg,
            borderWidth: 1,
            borderColor: castLive ? palette.accent : tileBorder,
            borderRadius: 14,
            padding: 13,
            gap: 10,
            opacity: !connected || busy ? 0.42 : pressed ? 0.78 : 1,
            transform: [{ scale: pressed ? 0.985 : 1 }],
          })}
        >
          <View className="flex-row items-center justify-between">
            <View
              style={{
                width: 34,
                height: 34,
                borderRadius: 10,
                backgroundColor: castLive
                  ? isLight
                    ? 'rgba(255,255,255,0.14)'
                    : 'rgba(13,13,13,0.16)'
                  : tileIconBg,
                borderWidth: castLive ? 0 : 1,
                borderColor: tileIconBorder,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Cast
                size={16}
                strokeWidth={1.8}
                color={castLive ? palette.accentFg : palette.text}
              />
            </View>
            {castLive ? (
              <View
                style={{
                  width: 7,
                  height: 7,
                  borderRadius: 3.5,
                  backgroundColor: heroLiveDot,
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
                color: castLive ? palette.accentFg : palette.text,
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
                color: castLive
                  ? isLight
                    ? 'rgba(255,255,255,0.7)'
                    : 'rgba(13,13,13,0.68)'
                  : palette.muted,
                fontSize: 11,
              }}
            >
              {castLive ? 'All apps · Tap to stop' : 'System playback'}
            </Text>
          </View>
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
