import { describe, expect, test } from "bun:test";
import type { Channel } from "../api";
import { channelName, followedChannels, matchChannels, roomChannelTab } from "./roomChannels";

const channel = (id: string, fields: Partial<Channel> = {}): Channel => ({
  channel_id: id, title: `Channel ${id}`, url: `https://youtube.com/${id}`, thumbnail: "", tags: [], ...fields,
});

describe("the room's subscribed channels", () => {
  test("keeps only the followed ones, newest video first", () => {
    const list = followedChannels([
      channel("old", { latest_video_at: "2024-01-01T00:00:00Z" }),
      channel("gone", { followed: 0, latest_video_at: "2026-01-01T00:00:00Z" }),
      channel("new", { latest_video_at: "2025-06-01T00:00:00Z" }),
    ]);
    expect(list.map((item) => item.channel_id)).toEqual(["new", "old"]);
  });

  test("a channel with no video yet sorts last rather than first", () => {
    const list = followedChannels([channel("quiet"), channel("busy", { latest_video_at: "2020-01-01T00:00:00Z" })]);
    expect(list.map((item) => item.channel_id)).toEqual(["busy", "quiet"]);
  });

  test("an absent followed flag counts as subscribed, as the database defaults it", () => {
    expect(followedChannels([channel("a"), channel("b", { followed: 1 })]).length).toBe(2);
  });

  test("leaves the list it was given alone", () => {
    const given = [channel("a", { latest_video_at: "2024-01-01T00:00:00Z" }), channel("b", { latest_video_at: "2026-01-01T00:00:00Z" })];
    followedChannels(given);
    expect(given.map((item) => item.channel_id)).toEqual(["a", "b"]);
  });
});

describe("the name a channel is shown under", () => {
  test("prefers the person's own name for it", () => {
    expect(channelName(channel("a", { title: "Veritasium", custom_title: "Science" }))).toBe("Science");
  });

  test("falls back to the channel's own title", () => {
    expect(channelName(channel("a", { title: "Veritasium", custom_title: null }))).toBe("Veritasium");
    expect(channelName(channel("a", { title: "Veritasium", custom_title: "" }))).toBe("Veritasium");
  });
});

describe("matching a search in the room against the channels", () => {
  const channels = [
    channel("ver", { title: "Veritasium", handle: "@veritasium", latest_video_at: "2026-01-01T00:00:00Z" }),
    channel("tom", { title: "Tom Scott", handle: "@TomScott", latest_video_at: "2025-01-01T00:00:00Z" }),
    channel("sci", { title: "SciShow", custom_title: "Science Show", latest_video_at: "2024-01-01T00:00:00Z" }),
    channel("off", { title: "Veritasium Clips", followed: 0, latest_video_at: "2026-06-01T00:00:00Z" }),
  ];

  test("finds a channel by part of its name, whatever the case", () => {
    expect(matchChannels(channels, "tom scott").map((item) => item.channel_id)).toEqual(["tom"]);
    expect(matchChannels(channels, "SCOTT").map((item) => item.channel_id)).toEqual(["tom"]);
  });

  test("finds a channel by its handle, with or without the @", () => {
    expect(matchChannels(channels, "veritasium").map((item) => item.channel_id)).toEqual(["ver"]);
    expect(matchChannels(channels, "@tomscott").map((item) => item.channel_id)).toEqual(["tom"]);
  });

  test("ignores spacing and punctuation, so a spoken search lands too", () => {
    expect(matchChannels(channels, "tomscott").map((item) => item.channel_id)).toEqual(["tom"]);
    expect(matchChannels(channels, "tom-scott").map((item) => item.channel_id)).toEqual(["tom"]);
    expect(matchChannels(channels, "Tom  Scott!").map((item) => item.channel_id)).toEqual(["tom"]);
  });

  test("folds accents, so a name can be typed without them", () => {
    const accented = [channel("fr", { title: "Science Étonnante", latest_video_at: "2026-01-01T00:00:00Z" })];
    expect(matchChannels(accented, "etonnante").map((item) => item.channel_id)).toEqual(["fr"]);
    expect(matchChannels(accented, "étonnante").map((item) => item.channel_id)).toEqual(["fr"]);
  });

  test("finds a channel by the @handle in its URL, which the channels list omits from the record", () => {
    const byUrl = [channel("tc", { title: "Technology Connections", url: "https://www.youtube.com/@TechnologyConnections" })];
    expect(matchChannels(byUrl, "technologyconnections").map((item) => item.channel_id)).toEqual(["tc"]);
  });

  test("finds a channel renamed by the person under either name", () => {
    expect(matchChannels(channels, "scishow").map((item) => item.channel_id)).toEqual(["sci"]);
    expect(matchChannels(channels, "science").map((item) => item.channel_id)).toEqual(["sci"]);
  });

  test("puts a name that starts with what was typed above one that merely contains it", () => {
    const list = matchChannels([
      channel("mid", { title: "The Science Hour", latest_video_at: "2026-01-01T00:00:00Z" }),
      channel("start", { title: "Science Weekly", latest_video_at: "2020-01-01T00:00:00Z" }),
    ], "science");
    expect(list.map((item) => item.channel_id)).toEqual(["start", "mid"]);
  });

  test("never offers a channel the profile has unfollowed", () => {
    expect(matchChannels(channels, "veritasium").map((item) => item.channel_id)).toEqual(["ver"]);
    expect(matchChannels(channels, "clips")).toEqual([]);
  });

  test("matches nothing on an empty or blank search", () => {
    expect(matchChannels(channels, "")).toEqual([]);
    expect(matchChannels(channels, "   ")).toEqual([]);
  });

  test("matches nothing when no channel answers to it", () => {
    expect(matchChannels(channels, "zzz")).toEqual([]);
  });

  test("stops at the limit, keeping the best matches", () => {
    const many = Array.from({ length: 10 }, (_, index) => channel(`c${index}`, { title: `Cooking ${index}`, latest_video_at: `202${index % 7}-01-01T00:00:00Z` }));
    expect(matchChannels(many, "cooking", 3).length).toBe(3);
  });
});

describe("the path of a channel in the room", () => {
  test("sits under the Tube tab", () => {
    expect(roomChannelTab("UC123")).toBe("videos/channel/UC123");
  });

  test("escapes an id that would break the address", () => {
    expect(roomChannelTab("a/b?c")).toBe("videos/channel/a%2Fb%3Fc");
  });
});
