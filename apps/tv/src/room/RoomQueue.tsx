import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Image, Pressable, StyleSheet, Text, View } from "react-native";
import type { Translate } from "../i18n";
import { MusicIcon } from "../music/MusicIcon";
import { PhoneChip } from "../phone/PhoneChip";
import { PhoneSectionTitle } from "../phone/PhoneList";
import { phoneColors, phoneType } from "../phone/phoneTheme";
import { roomSource } from "../../../../shared/room/roomState";
import type { RoomApi, RoomCurrent, RoomHistoryItem, RoomUpcoming } from "./roomApi";
import { fillRoom } from "./roomMessages";

type Song = { videoId: string; title: string; artist: string; art: string };

/** A list loaded from the server, kept on screen while a reload is under way. */
function useLoaded<T>(load: () => Promise<T>) {
  const [data, setData] = useState<T | null>(null);
  const [failed, setFailed] = useState(false);
  const live = useRef(true);
  useEffect(() => () => { live.current = false; }, []);
  const reload = useCallback(() => {
    load().then((value) => { if (live.current) { setData(value); setFailed(false); } }, () => { if (live.current) setFailed(true); });
  }, [load]);
  useEffect(() => { setData(null); reload(); }, [reload]);
  return { data, failed, reload };
}

/**
 * Reloads a list a while after the room's song changes: the server learns of
 * the change from the Echo a moment after the room shows it.
 */
function useReloadAfterSongChange(songKey: string, reload: () => void, delaysMs: readonly number[]) {
  const last = useRef(songKey);
  useEffect(() => {
    if (songKey === last.current) return;
    last.current = songKey;
    const timers = delaysMs.map((delay) => setTimeout(reload, delay));
    return () => timers.forEach(clearTimeout);
  }, [songKey, reload, delaysMs]);
}

// Up next: once the Echo reports the new song started, and again once the station has picked the one after it.
const UP_NEXT_RELOADS_MS = [3_000, 10_000] as const;
// Recently played: a song joins it once the next one has started.
const RECENT_RELOADS_MS = [20_000] as const;

function SongRow({ api, song, onPress }: { api: RoomApi; song: Song; onPress: () => void }) {
  const source = api.artSource(song.art);
  return <Pressable accessibilityRole="button" accessibilityLabel={[song.title, song.artist].filter(Boolean).join(", ")} onPress={onPress}
    style={({ pressed }) => [styles.row, pressed && styles.pressed]}>
    {source ? <Image source={source} style={styles.art} resizeMode="cover" resizeMethod="resize" />
      : <View style={[styles.art, styles.artEmpty]}><MusicIcon name="note" color={phoneColors.textMuted} size={18} /></View>}
    <View style={styles.copy}>
      <Text numberOfLines={1} style={styles.title}>{song.title}</Text>
      {song.artist ? <Text numberOfLines={1} style={styles.caption}>{song.artist}</Text> : null}
    </View>
  </Pressable>;
}

function Note({ text, onRetry, t }: { text: string; onRetry?: () => void; t: Translate }) {
  return <View style={styles.note}>
    <Text style={styles.noteText}>{text}</Text>
    {onRetry ? <PhoneChip label={t("musicRetry")} onPress={onRetry} /> : null}
  </View>;
}

/**
 * What the room's music plays next, and what its Echo played lately (its own
 * list, not the profile's whole history). Tapping a song plays the list in the
 * room from that song.
 */
export function RoomQueue({ api, roomName, current, t, onPlaySongs }: {
  api: RoomApi; roomName: string; current: RoomCurrent | null; t: Translate;
  onPlaySongs: (songs: Song[], from: number, title: string) => void;
}) {
  const upcoming = useLoaded<RoomUpcoming>(useCallback(() => api.upcoming(roomName), [api, roomName]));
  const recent = useLoaded<RoomHistoryItem[]>(useCallback(() => api.history(roomName, "music"), [api, roomName]));
  const songKey = current ? `${current.title ?? ""}|${current.artist ?? ""}|${current.state}` : "";
  useReloadAfterSongChange(songKey, upcoming.reload, UP_NEXT_RELOADS_MS);
  useReloadAfterSongChange(songKey, recent.reload, RECENT_RELOADS_MS);

  const songs: Song[] = upcoming.data?.songs ?? [];
  // What the Echo plays now wins over a song of ours it left behind, which may still read as playing.
  const elsewhere = current?.origin === "home-assistant" && current.state === "playing";
  const ours = Boolean(upcoming.data?.playing) && !elsewhere;
  const service = elsewhere && current ? roomSource(current.origin, current.source, current) : null;
  const named = service?.kind === "home-assistant" ? service.source : null;
  const idle = elsewhere
    ? named ? fillRoom(t("roomUpNextElsewhere"), { room: roomName, source: named }) : fillRoom(t("roomUpNextElsewhereUnnamed"), { room: roomName })
    : fillRoom(t("roomUpNextIdle"), { room: roomName });
  const recentSongs: Song[] = (recent.data ?? []).map((item) => ({ videoId: item.itemId, title: item.title, artist: item.artist, art: item.art }));
  const recentTitle = fillRoom(t("roomRecentHere"), { room: roomName });

  return <View style={styles.queue}>
    <PhoneSectionTitle title={t("roomUpNext")} />
    {upcoming.failed && !upcoming.data ? <Note text={t("roomQueueLoadFailed")} onRetry={upcoming.reload} t={t} />
      : !upcoming.data ? <ActivityIndicator style={styles.loading} color={phoneColors.textMuted} />
      : !ours ? <Note text={idle} t={t} />
      : songs.length ? songs.map((song, index) => <SongRow key={`${song.videoId}:${index}`} api={api} song={song} onPress={() => onPlaySongs(songs, index, t("roomUpNext"))} />)
      : <Note text={t("roomUpNextNothing")} t={t} />}
    {ours && upcoming.data?.station ? <Text style={styles.hint}>{t("roomUpNextStation")}</Text> : null}
    <PhoneSectionTitle title={recentTitle} />
    {recent.failed && !recent.data ? <Note text={t("roomQueueLoadFailed")} onRetry={recent.reload} t={t} />
      : !recent.data ? <ActivityIndicator style={styles.loading} color={phoneColors.textMuted} />
      : !recentSongs.length ? <Note text={fillRoom(t("roomRecentEmpty"), { room: roomName })} t={t} />
      : recentSongs.map((song, index) => <SongRow key={`${song.videoId}:${index}`} api={api} song={song} onPress={() => onPlaySongs(recentSongs, index, recentTitle)} />)}
  </View>;
}

const styles = StyleSheet.create({
  queue: { paddingTop: 16, paddingBottom: 24 },
  row: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingVertical: 8 },
  pressed: { backgroundColor: "rgba(255,255,255,0.08)" },
  art: { width: 44, height: 44, borderRadius: 6, backgroundColor: phoneColors.surfaceRaised },
  artEmpty: { alignItems: "center", justifyContent: "center" },
  copy: { flex: 1, gap: 2 },
  title: { ...phoneType.title, color: phoneColors.text },
  caption: { ...phoneType.caption, color: phoneColors.textMuted },
  note: { gap: 10, paddingHorizontal: 16, paddingVertical: 8, alignItems: "flex-start" },
  noteText: { ...phoneType.body, color: phoneColors.textMuted },
  hint: { ...phoneType.caption, color: phoneColors.textMuted, paddingHorizontal: 16, paddingTop: 4 },
  loading: { padding: 16 },
});
