import { useCallback, useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { Translate } from "../i18n";
import { MusicIcon } from "../music/MusicIcon";
import { PhoneListRow, PhoneSectionTitle } from "../phone/PhoneList";
import { phoneColors, phoneType } from "../phone/phoneTheme";
import type { RoomApi, RoomVideoQueue as Queue } from "./roomApi";

// The server learns that a video started a moment after the room shows it.
const RELOADS_MS = [0, 3_000, 10_000] as const;

/** The videos waiting in the room's queue, each to move first (tap) or take out. Nothing at all while none waits. */
export function RoomVideoQueue({ api, roomName, playingKey, changed, t, onFailed }: {
  api: RoomApi; roomName: string;
  /** What the room plays, to load the list again when it changes. */
  playingKey: string;
  /** Goes up when a video was queued from this screen. */
  changed: number;
  t: Translate; onFailed: (error: string) => void;
}) {
  const [queue, setQueue] = useState<Queue | null>(null);
  const load = useCallback(() => api.videoQueue(roomName).then(setQueue, () => {}), [api, roomName]);
  useEffect(() => {
    const timers = RELOADS_MS.map((delay) => setTimeout(() => void load(), delay));
    return () => timers.forEach(clearTimeout);
  }, [changed, load, playingKey]);
  if (!queue?.videos.length) return null;
  const act = (run: () => Promise<unknown>) => () => { run().then(load, (error: unknown) => onFailed(error instanceof Error ? error.message : String(error))); };
  return <View style={styles.queue}>
    <PhoneSectionTitle title={t("roomUpNext")} />
    {queue.videos.map((video, index) => <PhoneListRow key={video.videoId} title={video.title} detail={index ? [video.channel, t("musicPlayNext")].filter(Boolean).join(" · ") : video.channel}
      onPress={index ? act(() => api.queueVideo(roomName, { kind: "video", videoId: video.videoId }, "next")) : undefined}
      trailing={<Pressable accessibilityRole="button" accessibilityLabel={`${t("musicRemoveFromQueue")}: ${video.title}`} hitSlop={10}
        onPress={act(() => api.unqueueVideo(roomName, video.videoId))}>
        <MusicIcon name="remove" color={phoneColors.textMuted} size={22} />
      </Pressable>} />)}
    {queue.continues ? <Text style={styles.hint}>{t(queue.continues === "playlist" ? "roomVideoThenPlaylist" : "roomVideoThenShuffle")}</Text> : null}
  </View>;
}

const styles = StyleSheet.create({
  queue: { paddingTop: 16 },
  hint: { ...phoneType.caption, color: phoneColors.textMuted, paddingHorizontal: 16, paddingTop: 4 },
});
