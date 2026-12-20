import type { Channel, Video } from "../types";

/**
 * The Echo plays a video's audio, which can't be served for live, upcoming,
 * private, unavailable or members-only videos, nor Shorts. A YouTube search
 * result comes back without a length when it is live or a premiere.
 */
export function roomPlayable(video: Video): boolean {
  return video.is_short !== 1 && !video.is_private && !video.is_unavailable && !video.members_only
    && (video.live_status === "none" || video.live_status === "was_live")
    && (!video.external || /\d/.test(video.duration ?? ""));
}

/** The name shown for a channel: the person's own name for it wins. */
export function roomChannelName(channel: Channel): string {
  return (channel.custom_title || channel.title || "").trim();
}

/**
 * The subscribed channels (`followed` is 1 unless set to 0), the one with the
 * newest video first; one with no video yet sorts last.
 */
export function roomFollowedChannels(channels: readonly Channel[]): Channel[] {
  return channels.filter((channel) => channel.followed !== 0)
    .sort((a, b) => (b.latest_video_at ?? "").localeCompare(a.latest_video_at ?? ""));
}

/** A channel page in the Tube tab: `followed` channels can also be asked of the Echo by name. */
export type RoomTubePage = { kind: "channel"; id: string; name: string; followed: boolean } | { kind: "playlist"; id: string; title: string };
