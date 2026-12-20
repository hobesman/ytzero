import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Image, Pressable, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import type { Translate } from "../i18n";
import { Control } from "../music/MusicPlayerViews";
import { MusicIcon } from "../music/MusicIcon";
import { phoneColors, phoneType } from "../phone/phoneTheme";
import {
  bookSeekSeconds, clockDuration, liveBookPosition, livePosition, roomCanSeek, roomLyricsSong, roomSource, roomVolume,
  type PendingControl, type RoomDisplay, type RoomSource,
} from "../../../../shared/room/roomState";
import type { AlexaRoom, RoomApi, RoomCurrent, SkillNames } from "./roomApi";
import { RoomIcon } from "./RoomIcon";
import type { RoomLyricsSources } from "./roomLyrics";
import { RoomLyricsView } from "./RoomLyricsView";
import { fillRoom } from "./roomMessages";
import { useNow, type RoomCommand } from "./useRoomState";

function sourceLabel(source: RoomSource, names: SkillNames, t: Translate): string {
  if (source.kind === "music") return names.music ?? t("roomSourceMusic");
  if (source.kind === "video") return names.video ?? t("roomSourceVideo");
  if (source.kind === "books") return names.books ?? t("roomSourceBooks");
  if (source.kind === "movies") return names.movies ?? t("roomSourceMovies");
  return source.source ?? t("roomSourceEcho");
}

function Badge({ label, accent }: { label: string; accent?: boolean }) {
  return <View style={[styles.badge, accent && styles.badgeAccent]}><Text style={[styles.badgeText, accent && styles.badgeTextAccent]}>{label}</Text></View>;
}

/** The cover, or a note on a plain tile; a movie's poster is shown whole, 2:3. */
function RoomArt({ api, url, size, poster }: { api: RoomApi; url: string | null | undefined; size: number; poster: boolean }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [url]);
  const source = api.artSource(url);
  const box = poster ? { width: size * (2 / 3), height: size, borderRadius: 10 } : { width: size, height: size, borderRadius: 12 };
  if (!source || failed) return <View style={[box, styles.artEmpty]}><MusicIcon name="note" color={phoneColors.textMuted} size={size * 0.35} /></View>;
  return <Image source={source} style={[box, styles.art]} resizeMode={poster ? "contain" : "cover"} onError={() => setFailed(true)} />;
}

/**
 * The song's, video's or chapter's progress. Where playback can move, a tap
 * on the bar jumps there; until the Echo gets there, the bar shows the place
 * asked for.
 */
function RoomProgress({ current, receivedAt, onSeek, pendingMs, t }: {
  current: RoomCurrent; receivedAt: number; onSeek?: (ms: number) => void; pendingMs?: number; t: Translate;
}) {
  const [width, setWidth] = useState(1);
  const now = useNow(1000, current.state === "playing");
  const position = livePosition(current, receivedAt, now);
  if (!position) return null;
  const max = position.durationMs ?? Math.max(position.positionMs, 1);
  const shown = Math.min(pendingMs ?? position.positionMs, max);
  return <View style={styles.progress}>
    <Pressable disabled={!onSeek} accessibilityRole={onSeek ? "adjustable" : "progressbar"} accessibilityLabel={onSeek ? t("roomSeek") : undefined}
      accessibilityValue={{ text: `${clockDuration(shown)} / ${position.durationMs ? clockDuration(position.durationMs) : ""}` }}
      onLayout={(event) => setWidth(Math.max(1, event.nativeEvent.layout.width))}
      onPress={(event) => onSeek?.(Math.round((event.nativeEvent.locationX / width) * max))} style={styles.bar}>
      <View style={styles.track}><View style={[styles.fill, pendingMs !== undefined && styles.fillWaiting, { width: `${(shown / max) * 100}%` }]} /></View>
    </Pressable>
    <View style={styles.times}>
      <Text style={styles.time}>{clockDuration(shown)}</Text>
      <Text style={styles.time}>{position.durationMs ? clockDuration(position.durationMs) : ""}</Text>
    </View>
  </View>;
}

/** A book's chapter and its place in the whole book. */
function RoomBookProgress({ current, receivedAt, t }: { current: RoomCurrent; receivedAt: number; t: Translate }) {
  const now = useNow(1000, current.state === "playing");
  const book = current.book;
  const position = liveBookPosition(current, receivedAt, now);
  if (!book || !position) return null;
  const chapter = book.chapterIndex !== null
    ? fillRoom(t("roomBookChapterOf"), { chapter: book.chapterTitle || String(book.chapterIndex + 1), number: book.chapterIndex + 1, count: book.chapterCount })
    : null;
  return <View style={styles.book}>
    {chapter ? <Text numberOfLines={2} style={styles.chapter}>{chapter}</Text> : null}
    <View style={styles.track}><View style={[styles.fill, styles.fillMuted, { width: `${(position.positionMs / Math.max(position.durationMs, 1)) * 100}%` }]} /></View>
    <View style={styles.times}>
      <Text style={styles.time}>{fillRoom(t("roomBookPosition"), { position: clockDuration(position.positionMs), duration: clockDuration(position.durationMs) })}</Text>
      <Text style={styles.time}>{fillRoom(t("roomBookLeft"), { time: clockDuration(position.leftMs) })}</Text>
    </View>
  </View>;
}

/**
 * The Echo's volume, 0 to 10: quieter, louder, or a tap on the bar. Presses
 * add up and are sent once the finger rests, so three taps are one command.
 */
function RoomVolume({ room, control, onVolume, t }: { room: AlexaRoom | null; control: PendingControl | null; onVolume: (volume: number) => void; t: Translate }) {
  const [draft, setDraft] = useState<number | null>(null);
  const [width, setWidth] = useState(1);
  const reported = roomVolume(room);
  const waiting = control?.action === "volume" ? control.volume ?? null : null;
  // The rooms list re-renders this every few seconds; the latest callback is the one to call.
  const send = useRef(onVolume);
  send.current = onVolume;
  useEffect(() => {
    if (draft === null) return;
    const timer = setTimeout(() => { send.current(draft); setDraft(null); }, 450);
    return () => clearTimeout(timer);
  }, [draft]);
  const value = draft ?? waiting ?? reported;
  const base = value ?? 5;
  const change = (next: number) => setDraft(Math.max(0, Math.min(10, next)));
  return <View style={styles.volume}>
    <Control label={t("roomVolumeDown")} onPress={() => change(base - 1)} size={40}><RoomIcon name="volumeDown" color={phoneColors.text} size={22} /></Control>
    <Pressable accessibilityRole="adjustable" accessibilityLabel={t("roomVolume")} accessibilityValue={{ min: 0, max: 10, now: value ?? undefined }}
      onLayout={(event) => setWidth(Math.max(1, event.nativeEvent.layout.width))}
      onPress={(event) => change(Math.round((event.nativeEvent.locationX / width) * 10))} style={styles.volumeBar}>
      <View style={styles.track}>{value !== null ? <View style={[styles.fill, waiting !== null && draft === null && styles.fillWaiting, { width: `${value * 10}%` }]} /> : null}</View>
    </Pressable>
    <Text style={styles.volumeValue}>{value ?? "–"}</Text>
    <Control label={t("roomVolumeUp")} onPress={() => change(base + 1)} size={40}><RoomIcon name="volumeUp" color={phoneColors.text} size={22} /></Control>
  </View>;
}

/** The room's now playing with its controls: the phone's version of the web room page's panel. */
export function RoomNowPlaying({ api, roomName, room, display, control, receivedAt, names, onCommand, lyricsSources, locale, onLyricsOpen, t }: {
  api: RoomApi; roomName: string; room: AlexaRoom | null; display: RoomDisplay; control: PendingControl | null;
  receivedAt: number; names: SkillNames; onCommand: RoomCommand; lyricsSources: RoomLyricsSources; locale: string; onLyricsOpen: () => void; t: Translate;
}) {
  const window = useWindowDimensions();
  const [failure, setFailure] = useState<string | null>(null);
  const [lyricsOpen, setLyricsState] = useState(false);
  // The lyrics take the cover's place at the top of the page: scroll there, where they can be read whole.
  const setLyricsOpen = (open: boolean) => { setLyricsState(open); if (open) onLyricsOpen(); };
  const song = roomLyricsSong(room);
  useEffect(() => {
    if (!failure) return;
    const timer = setTimeout(() => setFailure(null), 8000);
    return () => clearTimeout(timer);
  }, [failure]);

  /** `shown` is what the screen shows while waiting: for a seek, the place on the bar. */
  const send = (action: "pause" | "resume" | "next" | "previous" | "skip" | "seek" | "volume", amount?: number, shown?: number) => {
    setFailure(null);
    const body = action === "volume" ? { action, volume: amount ?? 5 }
      : action === "skip" ? { action, seconds: amount ?? 30 }
      : action === "seek" ? { action, seconds: amount ?? 0 }
      : { action };
    void onCommand(roomName, action, () => api.control(roomName, body), action === "volume" ? amount : shown).then((error) => {
      if (error) setFailure(fillRoom(t("roomCommandFailed"), { room: roomName, error }));
    });
  };

  const item = display.kind === "starting" ? display.item : display.kind === "idle" ? display.last : display.current;
  const source = display.kind === "starting" ? roomSource(display.item.skill)
    : display.kind === "idle" ? null : roomSource(display.current.origin, display.current.source, display.current);
  const playing = display.kind === "playing" || display.kind === "starting";
  const book = source?.kind === "books";
  const current = display.kind === "playing" || display.kind === "paused" ? display.current : null;
  const pendingMs = control?.action === "seek" ? control.target : undefined;
  // A book's bar is its chapter's; the skill jumps to a place in the whole book.
  const seek = current && roomCanSeek(room, current)
    ? (ms: number) => send("seek", book && current.book ? bookSeekSeconds(current.book, ms) : Math.round(ms / 1000), ms)
    : undefined;
  const busy = (action: PendingControl["action"]) => control?.action === action;
  const glyph = (action: PendingControl["action"], icon: React.ReactNode, color = phoneColors.text) => busy(action) ? <ActivityIndicator color={color} /> : icon;
  const art = Math.min(window.width - 96, window.height * 0.34, 320);
  // A line of the lyrics is a place in the song or video, or in the whole book; the bar shows it in the chapter.
  const seekLine = seek && current ? (seconds: number) => {
    const chapterStart = book && current.book ? current.book.bookPositionMs - (current.book.chapterPositionMs ?? 0) : 0;
    send("seek", seconds, Math.max(0, seconds * 1000 - chapterStart));
  } : undefined;
  const lyricsShown = lyricsOpen && song;

  return <View style={styles.panel} accessibilityLabel={t("roomNowPlaying")} accessibilityLiveRegion="polite">
    {lyricsShown ? <RoomLyricsView song={song} sources={lyricsSources} locale={locale} current={current} receivedAt={receivedAt}
      height={Math.max(art, window.height * 0.42)} onSeek={seekLine} t={t} />
      : <Pressable disabled={!song} accessibilityRole="button" accessibilityLabel={t("musicLyrics")} onPress={() => setLyricsOpen(true)}>
        <RoomArt api={api} url={item?.art} size={art} poster={source?.kind === "movies"} />
      </Pressable>}
    <View style={styles.badges}>
      {source ? <Badge label={sourceLabel(source, names, t)} accent={source.kind !== "home-assistant"} /> : null}
      {display.kind === "starting" || control?.action === "play" ? <Badge label={t("roomStarting")} /> : null}
      {display.kind === "paused" ? <Badge label={t("roomPaused")} /> : null}
      {display.kind === "idle" && item ? <Badge label={t("roomLastPlayed")} /> : null}
    </View>
    <View style={styles.copy}>
      <Text numberOfLines={2} style={styles.title}>{item?.title || t("roomNothingPlaying")}</Text>
      {item?.artist ? <Text numberOfLines={1} style={styles.artist}>{item.artist}</Text> : null}
    </View>
    {current ? <RoomProgress current={current} receivedAt={receivedAt} onSeek={seek} pendingMs={pendingMs} t={t} /> : null}
    {book && current ? <RoomBookProgress current={current} receivedAt={receivedAt} t={t} /> : null}
    <View style={styles.controls}>
      {book ? <>
        <Control label={t("roomPreviousChapter")} onPress={() => send("previous")}>{glyph("previous", <MusicIcon name="previous" color={phoneColors.text} size={26} />)}</Control>
        <Control label={t("roomSkipBack")} onPress={() => send("skip", -30)}>{glyph("skip", <RoomIcon name="skipBack" color={phoneColors.text} size={28} />)}</Control>
      </> : <Control label={t("roomPrevious")} onPress={() => send("previous")}>{glyph("previous", <MusicIcon name="previous" color={phoneColors.text} size={28} />)}</Control>}
      <Control primary size={68} label={playing ? t("roomPause") : t("roomResume")} onPress={() => send(playing ? "pause" : "resume")}>
        {busy("pause") || busy("resume") ? <ActivityIndicator color={phoneColors.background} /> : <MusicIcon name={playing ? "pause" : "play"} color={phoneColors.background} size={32} />}
      </Control>
      {book ? <>
        <Control label={t("roomSkipForward")} onPress={() => send("skip", 30)}>{glyph("skip", <RoomIcon name="skipForward" color={phoneColors.text} size={28} />)}</Control>
        <Control label={t("roomNextChapter")} onPress={() => send("next")}>{glyph("next", <MusicIcon name="next" color={phoneColors.text} size={26} />)}</Control>
      </> : <Control label={t("roomNext")} onPress={() => send("next")}>{glyph("next", <MusicIcon name="next" color={phoneColors.text} size={28} />)}</Control>}
    </View>
    <RoomVolume room={room} control={control} onVolume={(volume) => send("volume", volume)} t={t} />
    {song ? <Pressable accessibilityRole="button" accessibilityState={{ selected: lyricsOpen }} accessibilityLabel={t("musicLyrics")}
      onPress={() => setLyricsOpen(!lyricsOpen)} style={styles.extra}>
      <MusicIcon name="lyrics" color={lyricsOpen ? phoneColors.accent : phoneColors.textMuted} size={18} />
      <Text style={[styles.extraLabel, lyricsOpen && styles.extraOn]}>{t("musicLyrics")}</Text>
    </Pressable> : null}
    {failure ? <Text accessibilityRole="alert" style={styles.failure}>{failure}</Text> : null}
  </View>;
}

const styles = StyleSheet.create({
  panel: { alignItems: "center", paddingHorizontal: 24, paddingTop: 12 },
  art: { backgroundColor: phoneColors.surfaceRaised },
  artEmpty: { backgroundColor: phoneColors.surfaceRaised, alignItems: "center", justifyContent: "center" },
  badges: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: 6, marginTop: 16, minHeight: 22 },
  badge: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999, backgroundColor: phoneColors.surfaceRaised },
  badgeAccent: { backgroundColor: phoneColors.accent },
  badgeText: { ...phoneType.caption, fontWeight: "600", color: phoneColors.text },
  badgeTextAccent: { color: phoneColors.background },
  copy: { alignSelf: "stretch", alignItems: "center", gap: 4, marginTop: 10 },
  title: { ...phoneType.heading, color: phoneColors.text, textAlign: "center" },
  artist: { ...phoneType.body, fontSize: 15, color: phoneColors.textMuted, textAlign: "center" },
  progress: { alignSelf: "stretch", marginTop: 8 },
  bar: { paddingVertical: 12 },
  track: { height: 4, borderRadius: 2, backgroundColor: phoneColors.surfaceRaised, overflow: "hidden" },
  fill: { height: 4, backgroundColor: phoneColors.text },
  fillWaiting: { opacity: 0.5 },
  fillMuted: { backgroundColor: phoneColors.textMuted },
  times: { flexDirection: "row", justifyContent: "space-between", marginTop: 4 },
  time: { ...phoneType.caption, color: phoneColors.textMuted },
  book: { alignSelf: "stretch", gap: 6, marginTop: 8 },
  chapter: { ...phoneType.body, color: phoneColors.text },
  controls: { alignSelf: "stretch", flexDirection: "row", alignItems: "center", justifyContent: "space-evenly", marginTop: 16 },
  volume: { alignSelf: "stretch", flexDirection: "row", alignItems: "center", gap: 10, marginTop: 20 },
  volumeBar: { flex: 1, paddingVertical: 14 },
  volumeValue: { ...phoneType.title, color: phoneColors.text, width: 22, textAlign: "center" },
  extra: { flexDirection: "row", alignItems: "center", gap: 6, padding: 10, marginTop: 8 },
  extraLabel: { ...phoneType.caption, color: phoneColors.textMuted },
  extraOn: { color: phoneColors.accent },
  failure: { ...phoneType.body, color: phoneColors.danger, textAlign: "center", marginTop: 12 },
});
