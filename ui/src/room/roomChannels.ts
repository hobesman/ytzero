import type { Channel } from "../api";

/**
 * Which subscribed channels the room's Tube tab offers, and which of them a
 * search in the room matches. Kept free of React so it can be tested: the
 * tablet's channel list is the one place where "newest first" and "did the
 * person mean this channel" have to agree with what they see.
 */

/** The name shown for a channel: the person's own name for it wins. */
export function channelName(channel: Channel): string {
  return (channel.custom_title || channel.title || "").trim();
}

/** `followed` is 1 by default, so only an explicit 0 means unsubscribed. */
const followed = (channel: Channel) => channel.followed !== 0;

/**
 * The subscribed channels, the one with the newest video first. A channel YT
 * Zero has never seen a video from sorts last rather than first, which a plain
 * string compare of a null date would get wrong.
 */
export function followedChannels(channels: readonly Channel[]): Channel[] {
  return channels.filter(followed).sort((a, b) => (b.latest_video_at ?? "").localeCompare(a.latest_video_at ?? ""));
}

/**
 * Text as the search compares it: accents folded and everything but letters
 * and numbers dropped, the way the main search page does it. The room is
 * searched by voice as often as by keyboard, so "Tom Scott", "tomscott" and
 * "tom-scott" all have to find the same channel.
 */
function normalize(value: string): string {
  return value.normalize("NFD").replace(/[̀-ͯ]/g, "").toLocaleLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
}

/** A channel's @handle, which the channels list leaves out of the record but keeps in its URL. */
function handleFromUrl(url: string | undefined): string {
  return /\/@([^/?#]+)/.exec(url ?? "")?.[1] ?? "";
}

/** How well a channel answers to what was typed: 2 starts with it, 1 contains it, 0 not at all. */
function score(channel: Channel, needle: string): number {
  const fields = [channelName(channel), channel.title ?? "", channel.handle ?? "", handleFromUrl(channel.url)];
  let best = 0;
  for (const field of fields) {
    const text = normalize(field);
    if (!text) continue;
    if (text.startsWith(needle)) return 2;
    if (text.includes(needle)) best = 1;
  }
  return best;
}

/**
 * The subscribed channels a search in the room matches, names that start with
 * what was typed first and the rest by their newest video. A search for one
 * word of a channel's name should put that channel above the videos.
 */
export function matchChannels(channels: readonly Channel[], query: string, limit = 6): Channel[] {
  const needle = normalize(query);
  if (!needle) return [];
  return followedChannels(channels)
    .map((channel) => ({ channel, score: score(channel, needle) }))
    .filter((match) => match.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((match) => match.channel);
}

/** The path, under the Tube tab, of a channel's videos in the room. */
export function roomChannelTab(channelId: string): string {
  return `videos/channel/${encodeURIComponent(channelId)}`;
}
