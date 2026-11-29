import { describe, expect, test } from "bun:test";
import { collectSearchPlaylists, searchPlaylistFromLockup, searchPlaylists } from "./youtubeSearchPlaylists";

const byline = (content: string, browseId: string) => ({
  text: { content, commandRuns: [{ onTap: { innertubeCommand: { browseEndpoint: { browseId } } } }] },
});

// Shape captured from a live playlist-filtered youtube.com/results page.
function playlistLockup(contentId: string, owner = byline("Lofi Girl", "UCSJ4gkVC6NrvII8umztf0Ow")) {
  return {
    contentType: "LOCKUP_CONTENT_TYPE_PLAYLIST",
    contentId,
    contentImage: {
      collectionThumbnailViewModel: {
        primaryThumbnail: {
          thumbnailViewModel: {
            image: { sources: [{ url: "https://i.ytimg.com/small.jpg" }, { url: "https://i.ytimg.com/large.jpg" }] },
            overlays: [{ thumbnailOverlayBadgeViewModel: { thumbnailBadges: [{ thumbnailBadgeViewModel: { text: "86 videos" } }] } }],
          },
        },
      },
    },
    metadata: {
      lockupMetadataViewModel: {
        title: { content: "Study &amp; chill" },
        metadata: {
          contentMetadataViewModel: {
            metadataRows: [
              { metadataParts: [owner, { ...owner, text: { ...owner.text, content: "Playlist" } }] },
              { metadataParts: [{ text: { content: "View full playlist" } }] },
            ],
          },
        },
      },
    },
  };
}

describe("search playlists", () => {
  test("reads a playlist lockup", () => {
    expect(searchPlaylistFromLockup(playlistLockup("PLabc"))).toEqual({
      playlistId: "PLabc",
      title: "Study & chill",
      thumbnail: "https://i.ytimg.com/large.jpg",
      videoCount: "86 videos",
      channelId: "UCSJ4gkVC6NrvII8umztf0Ow",
      channelTitle: "Lofi Girl",
    });
  });

  test("skips mixes, ownerless playlists and other card types", () => {
    expect(searchPlaylistFromLockup(playlistLockup("RDCLAK5uy_abc"))).toBeNull();
    expect(searchPlaylistFromLockup(playlistLockup("PLnoowner", { text: { content: "Someone" } } as any))).toBeNull();
    expect(searchPlaylistFromLockup({ ...playlistLockup("abc"), contentType: "LOCKUP_CONTENT_TYPE_VIDEO" })).toBeNull();
  });

  test("collects each playlist once across both markups", () => {
    const data = {
      contents: [
        { lockupViewModel: playlistLockup("PLone") },
        { lockupViewModel: playlistLockup("PLone") },
        { playlistRenderer: {
          playlistId: "PLtwo",
          title: { simpleText: "Older layout" },
          thumbnails: [{ thumbnails: [{ url: "//i.ytimg.com/two.jpg" }] }],
          videoCount: "12",
          shortBylineText: { runs: [{ text: "Owner", navigationEndpoint: { browseEndpoint: { browseId: "UCowner" } } }] },
        } },
      ],
    };
    expect(collectSearchPlaylists(data).map((playlist) => [playlist.playlistId, playlist.thumbnail])).toEqual([
      ["PLtwo", "https://i.ytimg.com/two.jpg"],
      ["PLone", "https://i.ytimg.com/large.jpg"],
    ]);
  });

  test("a failed playlist fetch leaves the row empty", async () => {
    expect(await searchPlaylists(async () => { throw new Error("blocked"); })).toEqual([]);
    expect(await searchPlaylists(async () => null)).toEqual([]);
  });
});
