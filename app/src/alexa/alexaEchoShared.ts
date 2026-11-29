import { upsertMusicTracks } from "../music/musicCatalog";
import { createYouTubeMusicClient } from "../music/youtubeMusicClient";
import { createEchoMatcher, type EchoMatcher } from "./alexaEchoMatch";

let shared: EchoMatcher | null = null;

/**
 * The one matcher the server uses for songs an Echo plays: the listening
 * watcher, now playing and a tap on the room's cover all go through it, so
 * they share its search budget, its remembered misses and its lookups in flight.
 */
export function sharedEchoMatcher(): EchoMatcher {
  shared ??= createEchoMatcher({ search: createYouTubeMusicClient().searchSongs, remember: upsertMusicTracks });
  return shared;
}
