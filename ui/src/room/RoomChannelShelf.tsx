import { Badge, Button, List, ListRow, SectionHeader } from "../components/ui";
import { Shuffle, Sparkles, Tv } from "lucide-react";
import type { Channel } from "../api";
import { useI18n } from "../i18n";
import { img } from "../img";
import { channelName } from "./roomChannels";

type ChannelActions = { roomName: string; onOpen: (channel: Channel) => void; onLatest: (channel: Channel) => void; onShuffle: (channel: Channel) => void };

/**
 * Subscribed channels as rows: the avatar and the name open the channel, and
 * the buttons start it on the room's Echo without leaving the list. `badge`
 * marks a channel out among search results, where videos are the rest.
 */
export function RoomChannelRows({ channels, badge, roomName, onOpen, onLatest, onShuffle }: ChannelActions & { channels: Channel[]; badge?: boolean }) {
  const { t } = useI18n();
  return <List className="room-videos__list">
    {channels.map((channel) => <ListRow key={channel.channel_id} className={`room-videos__row${badge ? " room-videos__row--channel" : ""}`}
      media={<img className="room-videos__avatar" src={img(channel.thumbnail)} alt="" loading="lazy" />}
      title={channelName(channel)}
      meta={badge ? <Badge variant="accent">{t("roomChannelBadge")}</Badge> : undefined}
      onOpen={() => onOpen(channel)} openLabel={t("roomChannelOpen", { channel: channelName(channel) })}
      actions={<>
        <Button size="lg" variant="primary" leadingIcon={<Sparkles />} onClick={() => onLatest(channel)}>{t("roomVideoLatest")}</Button>
        <Button size="lg" leadingIcon={<Shuffle />} onClick={() => onShuffle(channel)}>{t("roomVideoShuffle")}</Button>
      </>} />)}
  </List>;
}

/** The Tube tab's own list of the room's subscribed channels, newest activity first. */
export function RoomChannelShelf({ channels, ...actions }: ChannelActions & { channels: Channel[] }) {
  const { t } = useI18n();
  if (!channels.length) return null;
  return <section className="music-shelf">
    <SectionHeader title={t("roomVideosChannels")} level={2} description={t("roomChannelOpenHint")} />
    <RoomChannelRows channels={channels} {...actions} />
  </section>;
}

/** The channels a search in the room matched, above its videos and marked apart from them. */
export function RoomChannelResults({ channels, ...actions }: ChannelActions & { channels: Channel[] }) {
  const { t } = useI18n();
  if (!channels.length) return null;
  return <section className="music-shelf">
    <SectionHeader title={t("roomChannelResults")} level={2} icon={<Tv />} description={t("roomChannelResultsHint")} />
    <RoomChannelRows channels={channels} badge {...actions} />
  </section>;
}
