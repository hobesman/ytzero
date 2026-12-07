import { Badge, Button, List, ListRow, SectionHeader } from "../components/ui";
import { ListVideo, Shuffle, Sparkles, Tv } from "lucide-react";
import type { Channel } from "../api";
import { useI18n } from "../i18n";
import { img } from "../img";
import { subscribedItem, type RoomChannelItem } from "./roomChannels";

export type RoomChannelActions = {
  onOpen: (channelId: string) => void; onLatest: (channelId: string) => void; onShuffle: (channelId: string) => void;
};

/**
 * Channels as rows: the avatar and the name open the channel. A followed
 * channel can also start on the room's Echo without leaving the list; one the
 * profile doesn't follow can't be asked for by name, so its videos are the
 * way in. `badge` marks a channel out among search results, where videos are
 * the rest.
 */
export function RoomChannelRows({ channels, badge, onOpen, onLatest, onShuffle }: RoomChannelActions & { channels: RoomChannelItem[]; badge?: boolean }) {
  const { t } = useI18n();
  return <List className="room-videos__list">
    {channels.map((channel) => <ListRow key={channel.channelId} className={`room-videos__row${badge ? " room-videos__row--channel" : ""}`}
      media={<img className="room-videos__avatar" src={img(channel.thumbnail)} alt="" loading="lazy" />}
      title={channel.name}
      description={channel.subscribed ? undefined
        : [channel.handle, channel.subscriberCount ? `${channel.subscriberCount} ${t("subscribers")}` : null, t("roomChannelNotFollowed")].filter(Boolean).join(" · ")}
      meta={badge ? <Badge variant="accent">{t("roomChannelBadge")}</Badge> : undefined}
      onOpen={() => onOpen(channel.channelId)} openLabel={t("roomChannelOpen", { channel: channel.name })}
      actions={channel.subscribed ? <>
        <Button size="lg" variant="primary" leadingIcon={<Sparkles />} onClick={() => onLatest(channel.channelId)}>{t("roomVideoLatest")}</Button>
        <Button size="lg" leadingIcon={<Shuffle />} onClick={() => onShuffle(channel.channelId)}>{t("roomVideoShuffle")}</Button>
      </> : <Button size="lg" leadingIcon={<ListVideo />} onClick={() => onOpen(channel.channelId)}>{t("roomChannelVideos")}</Button>} />)}
  </List>;
}

/** The Tube tab's own list of the room's subscribed channels, newest activity first. */
export function RoomChannelShelf({ channels, ...actions }: RoomChannelActions & { channels: Channel[] }) {
  const { t } = useI18n();
  if (!channels.length) return null;
  return <section className="music-shelf">
    <SectionHeader title={t("roomVideosChannels")} level={2} description={t("roomChannelOpenHint")} />
    <RoomChannelRows channels={channels.map(subscribedItem)} {...actions} />
  </section>;
}

/** The channels a search in the room found, above its videos and marked apart from them. */
export function RoomChannelResults({ channels, ...actions }: RoomChannelActions & { channels: RoomChannelItem[] }) {
  const { t } = useI18n();
  if (!channels.length) return null;
  return <section className="music-shelf">
    <SectionHeader title={t("roomChannelResults")} level={2} icon={<Tv />} description={t("roomChannelResultsHint")} />
    <RoomChannelRows channels={channels} badge {...actions} />
  </section>;
}
