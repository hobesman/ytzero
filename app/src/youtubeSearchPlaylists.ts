import { decodeHtmlEntities } from "./htmlEntities";

/** A YouTube playlist found by search. Opens on the followed-playlist page. */
export interface PlaylistSearchResult {
  playlistId: string;
  title: string;
  thumbnail: string;
  videoCount: string;
  channelId: string;
  channelTitle: string;
}

// YouTube's "Playlist" search filter. The default results page rarely carries
// more than a couple of playlists, so search asks for them separately.
export const SEARCH_PLAYLIST_FILTER = "&sp=EgIQAw%3D%3D";

function deepCollect(node: any, key: string, out: any[] = []): any[] {
  if (!node || typeof node !== "object") return out;
  if (Array.isArray(node)) {
    for (const item of node) deepCollect(item, key, out);
    return out;
  }
  for (const [name, value] of Object.entries(node)) {
    if (name === key) out.push(value);
    else deepCollect(value, key, out);
  }
  return out;
}

function channelBrowseId(part: any): string {
  const id = String(part?.text?.commandRuns?.[0]?.onTap?.innertubeCommand?.browseEndpoint?.browseId ?? "");
  return id.startsWith("UC") ? id : "";
}

const https = (url: string) => url.startsWith("//") ? `https:${url}` : url;

function largestSource(node: any): string {
  const sources = deepCollect(node, "sources").find((group: any) => Array.isArray(group) && group.some((source) => source?.url));
  return https(String(sources?.at(-1)?.url ?? ""));
}

/** Read one playlist card (lockupViewModel). Mixes ("RD…") are generated per
 * viewer and have no owning channel, so the playlist page cannot open them. */
export function searchPlaylistFromLockup(vm: any): PlaylistSearchResult | null {
  const type = String(vm?.contentType ?? "");
  const playlistId = String(vm?.contentId ?? "");
  if (!(type.includes("PLAYLIST") || type.includes("PODCAST")) || !playlistId || playlistId.startsWith("RD")) return null;
  const metadata = vm?.metadata?.lockupMetadataViewModel;
  const title = metadata?.title?.content;
  if (!title) return null;
  const rows = metadata?.metadata?.contentMetadataViewModel?.metadataRows ?? [];
  const channelPart = rows.flatMap((row: any) => row?.metadataParts ?? []).find(channelBrowseId);
  if (!channelPart) return null;
  const badges = deepCollect(vm?.contentImage, "thumbnailBadgeViewModel").map((badge: any) => String(badge?.text ?? ""));
  return {
    playlistId,
    title: decodeHtmlEntities(title),
    thumbnail: largestSource(vm?.contentImage),
    videoCount: badges.find((text: string) => /\d/.test(text)) ?? "",
    channelId: channelBrowseId(channelPart),
    channelTitle: decodeHtmlEntities(String(channelPart.text.content ?? "")),
  };
}

/** Read the older playlistRenderer markup that some layouts still serve. */
function searchPlaylistFromRenderer(r: any): PlaylistSearchResult | null {
  const playlistId = String(r?.playlistId ?? "");
  if (!playlistId || playlistId.startsWith("RD")) return null;
  const owner = (r.shortBylineText ?? r.longBylineText)?.runs?.find((run: any) =>
    String(run?.navigationEndpoint?.browseEndpoint?.browseId ?? "").startsWith("UC"));
  if (!owner) return null;
  const count = String(r.videoCountText?.runs?.map((run: any) => run.text).join("") ?? r.videoCount ?? "");
  return {
    playlistId,
    title: decodeHtmlEntities(r.title?.simpleText ?? r.title?.runs?.[0]?.text ?? ""),
    thumbnail: https(String(r.thumbnails?.[0]?.thumbnails?.at(-1)?.url ?? r.thumbnail?.thumbnails?.at(-1)?.url ?? "")),
    videoCount: count,
    channelId: owner.navigationEndpoint.browseEndpoint.browseId,
    channelTitle: decodeHtmlEntities(String(owner.text ?? "")),
  };
}

export function collectSearchPlaylists(data: any): PlaylistSearchResult[] {
  const out: PlaylistSearchResult[] = [];
  const seen = new Set<string>();
  const candidates = [
    ...deepCollect(data, "playlistRenderer").map(searchPlaylistFromRenderer),
    ...deepCollect(data, "lockupViewModel").map(searchPlaylistFromLockup),
  ];
  for (const playlist of candidates) {
    if (!playlist || seen.has(playlist.playlistId)) continue;
    seen.add(playlist.playlistId);
    out.push(playlist);
  }
  return out;
}

/** Playlists for a query, from the playlist-filtered results page. A failure
 * leaves the playlist row empty rather than failing the whole search. */
export async function searchPlaylists(fetchData: (filter: string) => Promise<any | null>): Promise<PlaylistSearchResult[]> {
  try {
    const data = await fetchData(SEARCH_PLAYLIST_FILTER);
    return data ? collectSearchPlaylists(data).slice(0, 12) : [];
  } catch {
    return [];
  }
}
