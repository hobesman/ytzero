import { describe, expect, test } from "bun:test";
import type { Channel, Video } from "../types";
import { roomFollowedChannels, roomPlayable } from "./roomTube";

const video = (fields: Partial<Video>) => ({ video_id: "v", title: "t", duration: "4:00", live_status: "none", ...fields }) as Video;
const channel = (id: string, fields: Partial<Channel>) => ({ channel_id: id, title: id, thumbnail: "", tags: [], ...fields }) as Channel;

describe("room tube", () => {
  test("only videos whose audio the Echo can play", () => {
    expect(roomPlayable(video({}))).toBe(true);
    expect(roomPlayable(video({ live_status: "was_live" }))).toBe(true);
    expect(roomPlayable(video({ is_short: 1 }))).toBe(false);
    expect(roomPlayable(video({ live_status: "live" }))).toBe(false);
    expect(roomPlayable(video({ members_only: 1 }))).toBe(false);
    expect(roomPlayable(video({ is_unavailable: 1 }))).toBe(false);
    // A YouTube search result with no length is live or a premiere.
    expect(roomPlayable(video({ external: 1, duration: null }))).toBe(false);
    expect(roomPlayable(video({ external: 1, duration: "12:01" }))).toBe(true);
  });

  test("followed channels, newest video first, none-yet last", () => {
    const list = roomFollowedChannels([
      channel("old", { latest_video_at: "2026-01-01" }), channel("none", {}),
      channel("gone", { followed: 0, latest_video_at: "2026-12-01" }), channel("new", { latest_video_at: "2026-06-01" }),
    ]);
    expect(list.map((item) => item.channel_id)).toEqual(["new", "old", "none"]);
  });
});
