import { SonosClient } from './client';
import type { Speaker } from './types';

export async function resolveDiscoveredSpeakers(
  locations: string[],
  connect: (location: string) => Promise<Speaker> = (location) => SonosClient.connect(location),
  listPeers: (speaker: Speaker) => Promise<string[]> = (speaker) =>
    new SonosClient(speaker).peerLocations(),
): Promise<Speaker[]> {
  const uniqueLocations = [...new Set(locations)];
  if (uniqueLocations.length === 0) return [];

  const results = await Promise.allSettled(uniqueLocations.map((location) => connect(location)));
  const speakers = results.flatMap((result) =>
    result.status === 'fulfilled' ? [result.value] : [],
  );

  if (speakers.length === 0) {
    const firstFailure = results.find(
      (result): result is PromiseRejectedResult => result.status === 'rejected',
    );
    if (firstFailure) throw firstFailure.reason;
    return [];
  }

  const seenLocations = new Set([
    ...uniqueLocations,
    ...speakers.map((speaker) => speaker.location),
  ]);
  const topologySpeaker = speakers.find((speaker) => speaker.services.topology);
  if (topologySpeaker) {
    try {
      const peerLocations = (await listPeers(topologySpeaker)).filter(
        (location) => !seenLocations.has(location),
      );
      if (peerLocations.length > 0) {
        const peerResults = await Promise.allSettled(
          peerLocations.map((location) => connect(location)),
        );
        for (const result of peerResults) {
          if (result.status === 'fulfilled') speakers.push(result.value);
        }
      }
    } catch {
      // Best-effort peer expansion; keep already-discovered speakers.
    }
  }

  return [...new Map(speakers.map((speaker) => [speaker.id, speaker])).values()].sort((a, b) =>
    a.name.localeCompare(b.name),
  );
}
