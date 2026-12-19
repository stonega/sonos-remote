import type { PlayableTrack } from '../sonos/types';

export type LocalAudioTrack = {
  id: string;
  title: string;
  artist: string;
  album: string;
  duration: number;
  mimeType: string;
  ext: string;
  size: number;
};

export function toPlayableTrack(track: LocalAudioTrack, baseUrl: string): PlayableTrack {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  return {
    id: track.id,
    uri: `${cleanBase}/track/${track.id}.${track.ext}`,
    title: track.title,
    artist: track.artist,
    album: track.album,
    duration: Math.round(track.duration),
    mimeType: track.mimeType,
    artwork: `${cleanBase}/art/${track.id}.jpg`,
  };
}

export function filterLocalTracks(tracks: LocalAudioTrack[], query: string): LocalAudioTrack[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return tracks;
  return tracks.filter(
    (track) =>
      track.title.toLowerCase().includes(needle) ||
      track.artist.toLowerCase().includes(needle) ||
      track.album.toLowerCase().includes(needle),
  );
}
