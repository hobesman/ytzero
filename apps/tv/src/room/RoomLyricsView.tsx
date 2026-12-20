import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Animated, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import type { Translate } from "../i18n";
import type { MusicLyrics } from "../music/musicApi";
import { currentLyricIndex } from "../music/musicLyrics";
import { PhoneChip } from "../phone/PhoneChip";
import { phoneColors, phoneType } from "../phone/phoneTheme";
import { liveBookPosition, livePosition, type RoomLyricsSong } from "../../../../shared/room/roomState";
import type { RoomCurrent } from "./roomApi";
import { loadRoomLyrics, type RoomLyricsResult, type RoomLyricsSources } from "./roomLyrics";
import { fillRoom } from "./roomMessages";
import { useNow } from "./useRoomState";

type Loaded = { key: string; result: RoomLyricsResult | null; failed: boolean };

/**
 * A book's thousands of sentences: only those around the one being read are
 * drawn, in a window that moves a block at a time, so the text doesn't jump
 * a line with every sentence.
 */
const WINDOW_STEP = 40;

/** The lines for what the room plays, fetched once per song, video or book. */
function useRoomLyrics(song: NonNullable<RoomLyricsSong>, sources: RoomLyricsSources, locale: string) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [attempt, setAttempt] = useState(0);
  // The rooms list re-renders this every few seconds with a new song object for the same song.
  const latest = useRef({ song, sources });
  latest.current = { song, sources };
  useEffect(() => {
    let live = true;
    loadRoomLyrics(latest.current.song, latest.current.sources, locale).then(
      (result) => { if (live) setLoaded({ key: song.key, result, failed: false }); },
      () => { if (live) setLoaded({ key: song.key, result: null, failed: true }); },
    );
    return () => { live = false; };
  }, [attempt, locale, song.key]);
  return { loaded: loaded?.key === song.key ? loaded : null, retry: () => setAttempt((count) => count + 1) };
}

/**
 * Synced lines that follow the Echo: the one being sung or read is bright and
 * kept in the middle. Where the room can jump, a tap on a line goes there.
 * The lines slide inside a clipped box rather than scroll: a scroll view
 * inside the page's scroll view moved the page as it followed the song.
 */
function SyncedLines({ lines, current, receivedAt, book, height, onSeek }: {
  lines: NonNullable<MusicLyrics["synced"]>; current: RoomCurrent | null; receivedAt: number; book: boolean; height: number;
  onSeek?: (seconds: number) => void;
}) {
  const now = useNow(250, current?.state === "playing");
  // A book's lines are timed in the whole book; the progress bar's position is the chapter's.
  const position = (book ? liveBookPosition(current, receivedAt, now)?.positionMs : livePosition(current, receivedAt, now)?.positionMs) ?? 0;
  const index = currentLyricIndex(lines, position / 1000);
  const from = book ? Math.max(0, (Math.floor(Math.max(0, index) / WINDOW_STEP) - 1) * WINDOW_STEP) : 0;
  const shown = book ? lines.slice(from, from + WINDOW_STEP * 4) : lines;
  const offsets = useRef(new Map<number, { y: number; height: number }>());
  const [content, setContent] = useState(0);
  const [measured, setMeasured] = useState(0);
  const slide = useRef(new Animated.Value(0)).current;
  const placed = useRef(false);
  useEffect(() => {
    const line = offsets.current.get(Math.max(0, index));
    if (!line || !content) return;
    const top = Math.max(0, Math.min(line.y - height / 2 + line.height / 2, content - height));
    // The first placement jumps; after that each new line slides in.
    if (!placed.current) { slide.setValue(-top); placed.current = true; return; }
    Animated.timing(slide, { toValue: -top, duration: 350, useNativeDriver: true }).start();
  }, [content, height, index, measured, slide]);
  return <View style={[styles.clip, { height }]}>
    <Animated.View style={[styles.lines, { transform: [{ translateY: slide }] }]} onLayout={(event) => setContent(event.nativeEvent.layout.height)}>
      {shown.map((line, offset) => {
        const at = from + offset;
        return <Pressable key={`${at}:${line.time}`} disabled={!onSeek} accessibilityRole={onSeek ? "button" : "text"} accessibilityState={{ selected: at === index }}
          onLayout={(event) => { offsets.current.set(at, event.nativeEvent.layout); setMeasured((count) => count + 1); }}
          onPress={() => onSeek?.(Math.floor(line.time))}>
          <Text style={[styles.line, at < index && styles.past, at === index && styles.current]}>{line.text || "♪"}</Text>
        </Pressable>;
      })}
    </Animated.View>
  </View>;
}

/**
 * The room's lyrics view, in place of the artwork: a song's lyrics, a video's
 * subtitles, or a book's read-along text, following what the Echo plays.
 */
export function RoomLyricsView({ song, sources, locale, current, receivedAt, height, onSeek, t }: {
  song: NonNullable<RoomLyricsSong>; sources: RoomLyricsSources; locale: string; current: RoomCurrent | null; receivedAt: number;
  height: number; onSeek?: (seconds: number) => void; t: Translate;
}) {
  const { loaded, retry } = useRoomLyrics(song, sources, locale);
  const video = song.kind === "video";
  const book = song.kind === "book";
  const note = (text: string, again?: boolean, busy?: boolean) => <View style={[styles.note, { height }]}>
    {busy ? <ActivityIndicator color={phoneColors.textMuted} /> : null}
    {text ? <Text style={styles.noteText}>{text}</Text> : null}
    {again ? <PhoneChip label={t("musicRetry")} onPress={retry} /> : null}
  </View>;
  // A book's text is read out of its EPUB the first time, which takes a while: say so.
  if (!loaded) return <View style={styles.box}>{note(book ? t("roomBookTextLoading") : "", false, true)}</View>;
  if (loaded.failed) return <View style={styles.box}>{note(book ? t("roomBookTextFailed") : video ? t("roomCaptionsFailed") : t("musicLyricsFailed"), true)}</View>;
  const lyrics = loaded.result?.lyrics ?? null;
  const captions = loaded.result?.captions;
  if (!lyrics?.synced && !lyrics?.plain) {
    return <View style={styles.box}>{note(book ? t("roomBookTextNone") : video ? t("roomCaptionsNone") : lyrics?.instrumental ? t("musicLyricsInstrumental") : t("musicLyricsNone"))}</View>;
  }
  const source = captions ? fillRoom(t("roomCaptionsFrom"), { language: captions })
    : lyrics.source ? (lyrics.source === "LRCLIB" ? t("musicLyricsFrom").replace("{source}", "LRCLIB") : lyrics.source) : null;
  return <View style={styles.box} accessibilityLabel={t("musicLyrics")}>
    {lyrics.synced ? <SyncedLines key={song.key} lines={lyrics.synced} current={current} receivedAt={receivedAt} book={book} height={height} onSeek={onSeek} />
      : <ScrollView nestedScrollEnabled style={{ height }} contentContainerStyle={styles.lines}><Text style={styles.plain}>{lyrics.plain}</Text></ScrollView>}
    {source ? <Text style={styles.source}>{source}</Text> : null}
  </View>;
}

const styles = StyleSheet.create({
  box: { alignSelf: "stretch", borderRadius: 12, backgroundColor: phoneColors.surface, overflow: "hidden" },
  clip: { overflow: "hidden" },
  lines: { paddingHorizontal: 16, paddingVertical: 12, gap: 6 },
  line: { ...phoneType.title, fontSize: 19, lineHeight: 26, color: phoneColors.textMuted, opacity: 0.6 },
  past: { opacity: 0.8 },
  current: { color: phoneColors.text, opacity: 1 },
  plain: { ...phoneType.body, fontSize: 16, lineHeight: 24, color: phoneColors.text },
  note: { alignItems: "center", justifyContent: "center", gap: 12, padding: 24 },
  noteText: { ...phoneType.body, color: phoneColors.textMuted, textAlign: "center" },
  source: { ...phoneType.caption, color: phoneColors.textMuted, paddingHorizontal: 16, paddingBottom: 10, paddingTop: 2 },
});
