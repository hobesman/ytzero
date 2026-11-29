/** A YouTube playlist returned by `/search/youtube`. */
export interface PlaylistSearchResult {
  playlistId: string;
  title: string;
  thumbnail: string;
  videoCount: string;
  channelId: string;
  channelTitle: string;
}
