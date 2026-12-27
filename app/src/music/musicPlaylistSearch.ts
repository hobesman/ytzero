import { log } from "../logger";
import type { MusicPlaylist, YouTubeMusicClient } from "./youtubeMusicClient";

type PlaylistSearchClient = Pick<YouTubeMusicClient, "searchPlaylists" | "searchCommunityPlaylists">;

/** Up to `limit` playlists: YouTube Music's own first, then ones its users made.
 * Each side gets half the room; a side with fewer leaves the rest to the other. */
export function mergePlaylistResults(featured: MusicPlaylist[], community: MusicPlaylist[], limit = 12): MusicPlaylist[] {
  const seen = new Set<string>();
  const unique = (list: MusicPlaylist[]) => list.filter((playlist) => !seen.has(playlist.playlistId) && seen.add(playlist.playlistId));
  const ownFirst = unique(featured);
  const users = unique(community);
  const ownCount = Math.min(ownFirst.length, Math.max(Math.ceil(limit / 2), limit - users.length));
  return [...ownFirst.slice(0, ownCount), ...users.slice(0, limit - ownCount)];
}

async function orNone(search: Promise<MusicPlaylist[]>, event: string): Promise<MusicPlaylist[]> {
  try {
    return await search;
  } catch (error) {
    log.warn(event, { error: error instanceof Error ? error.message : String(error) });
    return [];
  }
}

/** Featured and community playlists for a music search. A failure on one side
 * leaves only the other; songs still answer when both fail. */
export async function searchMusicPlaylists(client: PlaylistSearchClient, userId: number, query: string, exact = false, limit = 12): Promise<MusicPlaylist[]> {
  const [featured, community] = await Promise.all([
    orNone(client.searchPlaylists(userId, query, exact), "music.search_playlists_failed"),
    orNone(client.searchCommunityPlaylists(userId, query, exact), "music.search_community_playlists_failed"),
  ]);
  return mergePlaylistResults(featured, community, limit);
}
