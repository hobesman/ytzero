import type { Channel, ChannelSearchResult } from "../api";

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

/**
 * A channel as a row in the room: one the profile follows, or one a YouTube
 * search found that it doesn't. Only a followed channel can be asked of the
 * Echo by name (its latest, a shuffle); any channel's videos play one by one.
 */
export type RoomChannelItem = {
  channelId: string; name: string; thumbnail: string; subscribed: boolean;
  /** YouTube's own figures, for a channel the profile doesn't follow. */
  handle?: string; subscriberCount?: string;
};

export function subscribedItem(channel: Channel): RoomChannelItem {
  return { channelId: channel.channel_id, name: channelName(channel), thumbnail: channel.thumbnail, subscribed: true };
}

/** How many channels YouTube's search may add after the profile's own. */
export const YOUTUBE_CHANNELS_HERE = 4;

/**
 * The channels a search in the room lists: the followed ones it matches by
 * name first, then the channels YouTube's search found, each once. YouTube
 * finding a channel the profile follows lists it as followed, even when its
 * name here doesn't match what was typed (a renamed channel, say).
 */
export function roomChannelResults(followed: readonly Channel[], query: string, youtube: readonly ChannelSearchResult[] | null,
  limits: { followed?: number; youtube?: number } = {}): RoomChannelItem[] {
  const items = matchChannels(followed, query, limits.followed).map(subscribedItem);
  const seen = new Set(items.map((item) => item.channelId));
  const byId = new Map(followedChannels(followed).map((channel) => [channel.channel_id, channel]));
  let added = 0;
  for (const result of youtube ?? []) {
    if (added >= (limits.youtube ?? YOUTUBE_CHANNELS_HERE)) break;
    if (!result.channelId || seen.has(result.channelId)) continue;
    seen.add(result.channelId);
    added++;
    const known = byId.get(result.channelId);
    items.push(known ? subscribedItem(known) : {
      channelId: result.channelId, name: result.title.trim(), thumbnail: result.thumbnail, subscribed: false,
      handle: result.handle || undefined, subscriberCount: result.subscriberCount || undefined,
    });
  }
  return items;
}

/** The path, under the Tube tab, of a channel's videos in the room. */
export function roomChannelTab(channelId: string): string {
  return `videos/channel/${encodeURIComponent(channelId)}`;
}
