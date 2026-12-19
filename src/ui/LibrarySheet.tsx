import { ListPlus, Music, Play, RefreshCw, Search, Shuffle, X } from 'lucide-react-native';
import { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Image,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { LocalAudioTrack, LocalMediaStatus } from '../../modules/sonos-network';
import { filterLocalTracks } from '../local/library';
import { displayTime } from '../player/policy';
import { Button, IconButton, Notice } from './Controls';
import { type Palette, radius } from './theme';

function TrackThumb({ uri, palette }: { uri: string | null; palette: Palette }) {
  const [failed, setFailed] = useState(false);
  return (
    <View
      style={{
        width: 44,
        height: 44,
        borderRadius: radius.xs,
        backgroundColor: palette.secondary,
        borderWidth: 1,
        borderColor: palette.border,
        alignItems: 'center',
        justifyContent: 'center',
        overflow: 'hidden',
      }}
    >
      <Music size={17} strokeWidth={1.6} color={palette.muted} />
      {uri && !failed ? (
        <Image
          source={{ uri }}
          style={StyleSheet.absoluteFill}
          resizeMode="cover"
          onError={() => setFailed(true)}
        />
      ) : null}
    </View>
  );
}

export function LibrarySheet({
  visible,
  onClose,
  palette,
  tracks,
  scanned,
  scanning,
  busy,
  error,
  notice,
  mediaStatus,
  artworkBaseUrl,
  onScan,
  onPlayTracks,
  onEnqueueTrack,
  onStopService,
}: {
  visible: boolean;
  onClose: () => void;
  palette: Palette;
  tracks: LocalAudioTrack[];
  scanned: boolean;
  scanning: boolean;
  busy: boolean;
  error: string | null;
  notice: string | null;
  mediaStatus: LocalMediaStatus;
  artworkBaseUrl: string;
  onScan: () => Promise<void>;
  onPlayTracks: (tracks: LocalAudioTrack[], startIndex: number) => Promise<boolean>;
  onEnqueueTrack: (track: LocalAudioTrack, playNext?: boolean) => Promise<boolean>;
  onStopService: () => Promise<void>;
}) {
  const insets = useSafeAreaInsets();
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (visible && !scanned && !scanning) {
      void onScan();
    }
  }, [visible, scanned, scanning, onScan]);

  const filtered = useMemo(() => filterLocalTracks(tracks, query), [tracks, query]);

  function shuffleAndPlay() {
    if (filtered.length === 0) return;
    const copy = [...filtered];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const a = copy[i];
      const b = copy[j];
      if (a && b) {
        copy[i] = b;
        copy[j] = a;
      }
    }
    void onPlayTracks(copy, 0).then((ok) => {
      if (ok) onClose();
    });
  }

  return (
    <Modal
      visible={visible}
      onRequestClose={onClose}
      animationType="slide"
      presentationStyle="fullScreen"
    >
      <View
        style={{
          flex: 1,
          backgroundColor: palette.background,
          paddingTop: insets.top,
          paddingBottom: insets.bottom,
        }}
      >
        <View style={{ paddingHorizontal: 22, paddingTop: 10, paddingBottom: 12 }}>
          <View
            className="flex-row items-center justify-between"
            style={{
              paddingBottom: 14,
              borderBottomWidth: 1,
              borderBottomColor: palette.border,
              marginBottom: 14,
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
                ON THIS PHONE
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
                Local Music
              </Text>
            </View>
            <View className="flex-row items-center gap-2">
              <IconButton
                icon={RefreshCw}
                label="Rescan local music"
                disabled={scanning}
                onPress={() => void onScan()}
                palette={palette}
                bordered
                size={38}
                iconSize={16}
              />
              <IconButton
                icon={X}
                label="Close local music"
                onPress={onClose}
                palette={palette}
                bordered
                size={38}
                iconSize={18}
              />
            </View>
          </View>

          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              backgroundColor: palette.subtleSurface,
              borderRadius: radius.sm,
              borderWidth: 1,
              borderColor: palette.borderStrong,
              paddingHorizontal: 12,
              gap: 8,
            }}
          >
            <Search size={16} strokeWidth={1.7} color={palette.muted} />
            <TextInput
              accessibilityLabel="Search local music"
              placeholder="Search songs, artists, albums"
              placeholderTextColor={palette.subtle}
              value={query}
              onChangeText={setQuery}
              autoCorrect={false}
              style={{
                flex: 1,
                color: palette.text,
                fontSize: 14,
                paddingVertical: 10,
              }}
            />
            {query ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Clear search"
                onPress={() => setQuery('')}
                style={{ padding: 6 }}
              >
                <X size={15} color={palette.muted} />
              </Pressable>
            ) : null}
          </View>

          {filtered.length > 0 ? (
            <View
              className="flex-row items-center justify-between"
              style={{ marginTop: 12, gap: 10 }}
            >
              <View className="flex-row items-center gap-2">
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Play all local tracks"
                  disabled={busy}
                  onPress={() =>
                    void onPlayTracks(filtered, 0).then((ok) => {
                      if (ok) onClose();
                    })
                  }
                  style={({ pressed }) => ({
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 6,
                    backgroundColor: palette.accent,
                    borderRadius: radius.sm,
                    paddingHorizontal: 13,
                    paddingVertical: 8,
                    opacity: busy ? 0.45 : pressed ? 0.72 : 1,
                  })}
                >
                  <Play size={13} color={palette.accentFg} fill={palette.accentFg} />
                  <Text style={{ color: palette.accentFg, fontSize: 13, fontWeight: '500' }}>
                    Play all
                  </Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Shuffle local tracks"
                  disabled={busy}
                  onPress={shuffleAndPlay}
                  style={({ pressed }) => ({
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 6,
                    backgroundColor: palette.surface,
                    borderWidth: 1,
                    borderColor: palette.borderStrong,
                    borderRadius: radius.sm,
                    paddingHorizontal: 13,
                    paddingVertical: 8,
                    opacity: busy ? 0.45 : pressed ? 0.72 : 1,
                  })}
                >
                  <Shuffle size={13} strokeWidth={1.8} color={palette.text} />
                  <Text style={{ color: palette.text, fontSize: 13, fontWeight: '500' }}>
                    Shuffle
                  </Text>
                </Pressable>
              </View>
              <Text style={{ color: palette.muted, fontSize: 12, fontVariant: ['tabular-nums'] }}>
                {filtered.length} {filtered.length === 1 ? 'track' : 'tracks'}
              </Text>
            </View>
          ) : null}

          {error ? (
            <View style={{ marginTop: 12 }}>
              <Notice palette={palette}>{error}</Notice>
            </View>
          ) : null}
          {notice ? (
            <View
              style={{
                marginTop: 12,
                backgroundColor: palette.subtleSurface,
                borderWidth: 1,
                borderColor: palette.border,
                borderRadius: radius.sm,
                paddingHorizontal: 12,
                paddingVertical: 9,
              }}
            >
              <Text style={{ color: palette.text, fontSize: 12, fontWeight: '500' }}>{notice}</Text>
            </View>
          ) : null}
        </View>

        {scanning ? (
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 }}>
            <ActivityIndicator color={palette.accentStrong} />
            <Text style={{ color: palette.muted, fontSize: 13 }}>
              Scanning music on this phone…
            </Text>
          </View>
        ) : filtered.length === 0 ? (
          <View
            style={{
              flex: 1,
              paddingHorizontal: 28,
              alignItems: 'center',
              justifyContent: 'center',
              gap: 12,
            }}
          >
            <View
              style={{
                width: 52,
                height: 52,
                borderRadius: radius.md,
                backgroundColor: palette.secondary,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Music size={22} strokeWidth={1.6} color={palette.muted} />
            </View>
            <Text style={{ color: palette.text, fontSize: 16, fontWeight: '600' }}>
              {tracks.length === 0 ? 'No local music found' : 'No matching tracks'}
            </Text>
            <Text
              style={{
                color: palette.muted,
                fontSize: 13,
                lineHeight: 20,
                textAlign: 'center',
              }}
            >
              {tracks.length === 0
                ? 'Add MP3, FLAC, M4A, WAV, or OGG audio files to your phone’s Music folder, then scan again.'
                : 'Try a different song, artist, or album name.'}
            </Text>
            <View style={{ width: '100%', marginTop: 8 }}>
              <Button
                title={tracks.length === 0 ? 'Scan phone music' : 'Clear search'}
                secondary
                palette={palette}
                onPress={() => {
                  if (tracks.length === 0) void onScan();
                  else setQuery('');
                }}
              />
            </View>
          </View>
        ) : (
          <FlatList
            data={filtered}
            keyExtractor={(item) => item.id}
            contentContainerStyle={{ paddingHorizontal: 22, paddingBottom: 24 }}
            ItemSeparatorComponent={() => (
              <View style={{ height: 1, backgroundColor: palette.border }} />
            )}
            renderItem={({ item, index }) => (
              <View
                style={{
                  paddingVertical: 11,
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 12,
                }}
              >
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Play ${item.title}`}
                  disabled={busy}
                  onPress={() =>
                    void onPlayTracks(filtered, index).then((ok) => {
                      if (ok) onClose();
                    })
                  }
                  style={({ pressed }) => ({
                    flex: 1,
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 12,
                    opacity: busy ? 0.45 : pressed ? 0.65 : 1,
                  })}
                >
                  <TrackThumb
                    uri={artworkBaseUrl ? `${artworkBaseUrl}/art/${item.id}.jpg` : null}
                    palette={palette}
                  />
                  <View style={{ flex: 1 }}>
                    <Text
                      numberOfLines={1}
                      style={{ color: palette.text, fontSize: 14, fontWeight: '500' }}
                    >
                      {item.title}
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
                      {[item.artist || 'Unknown artist', item.album, displayTime(item.duration)]
                        .filter(Boolean)
                        .join(' · ')}
                    </Text>
                  </View>
                </Pressable>
                <IconButton
                  icon={ListPlus}
                  label={`Add ${item.title} to Sonos queue`}
                  disabled={busy}
                  onPress={() => void onEnqueueTrack(item, false)}
                  palette={palette}
                  size={38}
                  iconSize={18}
                />
              </View>
            )}
          />
        )}

        {mediaStatus.running ? (
          <View
            style={{
              marginHorizontal: 22,
              marginBottom: 12,
              backgroundColor: palette.subtleSurface,
              borderWidth: 1,
              borderColor: palette.border,
              borderRadius: radius.sm,
              paddingHorizontal: 14,
              paddingVertical: 10,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
            }}
          >
            <Text style={{ color: palette.muted, fontSize: 12, flex: 1 }}>
              Local streaming server is running in the background
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Stop background streaming server"
              onPress={() => void onStopService()}
              style={{ paddingHorizontal: 8, paddingVertical: 4 }}
            >
              <Text style={{ color: palette.danger, fontSize: 12, fontWeight: '500' }}>Stop</Text>
            </Pressable>
          </View>
        ) : null}
      </View>
    </Modal>
  );
}
