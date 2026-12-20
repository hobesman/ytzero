import { useEffect, useState } from "react";
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { PhoneChoiceSheet } from "../phone/PhoneChoiceSheet";
import type { Translate } from "../i18n";
import { musicPlayer } from "../musicPlayer";
import { phoneColors, phoneType } from "../phone/phoneTheme";
import { onSleepTimerChange, setSleepTimer, sleepCountdownLabel, sleepTimer, sleepTimerChoice, sleepTimerRemaining, SLEEP_TIMER_CHOICES, type SleepTimerChoice } from "../sleepTimer";
import type { MusicApi, MusicTrack } from "./musicApi";
import { MusicIcon } from "./MusicIcon";
import { MusicLyricsView } from "./MusicLyricsView";
import { current, playingFrom, upNext } from "./musicQueue";
import type { MusicSession, MusicSessionState } from "./musicSession";
import { durationLabel, MusicArtwork, MusicTrackRow } from "./MusicTrackRow";

type Progress = { videoId: string | null; position: number; duration: number | null };

/**
 * The playing song's position and length, read from the player every second while shown.
 * The length is read too: a song that follows on by itself sends no state change, so the
 * session's player state would keep the previous song's length.
 */
function useProgress(state: MusicSessionState, track: MusicTrack | null, active: boolean) {
  const fromState = (): Progress => ({ videoId: state.player?.videoId ?? null, position: state.player?.position ?? 0, duration: state.player?.duration ?? null });
  const [progress, setProgress] = useState(fromState);
  useEffect(() => {
    setProgress(fromState());
    if (!active) return;
    const read = () => { void musicPlayer.getState().then((player) => { if (player) setProgress({ videoId: player.videoId, position: player.position, duration: player.duration }); }); };
    read();
    const timer = setInterval(read, 1000);
    return () => clearInterval(timer);
  }, [active, state.player?.videoId, state.player?.playing, state.player?.position]);
  // The player's length belongs to the song it was read for; until then, the catalogue's.
  const own = progress.videoId === track?.videoId ? progress.duration : null;
  return { position: progress.position, duration: own ?? track?.duration ?? 0 };
}

function useSleepTimerState() {
  const [timer, setTimer] = useState(sleepTimer);
  const [now, setNow] = useState(Date.now);
  useEffect(() => onSleepTimerChange(() => setTimer(sleepTimer())), []);
  useEffect(() => {
    if (timer.kind !== "time") return;
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(tick);
  }, [timer]);
  return { timer, remaining: sleepTimerRemaining(timer, now) };
}

/** A round player button: the music player's, and room mode's. */
export function Control({ label, onPress, children, size = 48, primary }: { label: string; onPress: () => void; children: React.ReactNode; size?: number; primary?: boolean }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} hitSlop={6} onPress={onPress}
    style={({ pressed }) => [{ width: size, height: size, borderRadius: size / 2 }, styles.control, primary && styles.primary, pressed && styles.pressed]}>
    {children}
  </Pressable>;
}

/** The bar above the tabs while a station plays; tapping it opens the player. */
export function MusicMiniBar({ api, session, state, t, onOpen }: { api: MusicApi; session: MusicSession; state: MusicSessionState; t: Translate; onOpen: () => void }) {
  const track = current(state.queue);
  const { position, duration } = useProgress(state, track ?? null, true);
  if (!track && !state.starting) return null;
  const playing = state.player?.playing ?? false;
  return <Pressable accessibilityRole="button" accessibilityLabel={t("musicNowPlaying")} onPress={onOpen} style={styles.mini}>
    <View style={[styles.miniProgress, { width: `${duration ? Math.min(100, (position / duration) * 100) : 0}%` }]} />
    {track ? <MusicArtwork api={api} url={track.thumbnail} size={40} radius={4} /> : <ActivityIndicator color={phoneColors.text} />}
    <View style={styles.miniCopy}>
      <Text numberOfLines={1} style={styles.miniTitle}>{track?.title ?? t("musicStarting")}</Text>
      {track ? <Text numberOfLines={1} style={styles.miniArtist}>{track.artist}</Text> : null}
    </View>
    {track ? <>
      <Control size={40} label={playing ? t("musicPause") : t("musicPlay")} onPress={() => session.togglePlay()}>
        {state.player?.buffering && !playing ? <ActivityIndicator color={phoneColors.text} /> : <MusicIcon name={playing ? "pause" : "play"} color={phoneColors.text} size={22} />}
      </Control>
      <Control size={40} label={t("musicNext")} onPress={() => session.next()}><MusicIcon name="next" color={phoneColors.text} size={20} /></Control>
    </> : null}
  </Pressable>;
}

/**
 * The full player: artwork, progress, controls, like / not this one, and what plays next.
 * `paneWidth` draws it in a pane beside the browse list (the landscape layout), with no close button.
 */
export function MusicNowPlaying({ api, session, state, t, onClose, onAddToPlaylist, paneWidth }: {
  api: MusicApi; session: MusicSession; state: MusicSessionState; t: Translate; onClose: () => void; onAddToPlaylist: (track: MusicTrack) => void; paneWidth?: number;
}) {
  const window = useWindowDimensions();
  const embedded = paneWidth !== undefined;
  const width = paneWidth ?? window.width;
  const height = window.height;
  const [sleepSheet, setSleepSheet] = useState(false);
  const [lyricsOpen, setLyricsOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [barWidth, setBarWidth] = useState(1);
  const sleep = useSleepTimerState();
  const track = current(state.queue);
  const { position, duration } = useProgress(state, track ?? null, true);
  const next = upNext(state.queue);
  const first = (state.queue?.index ?? 0) + 1;
  const source = playingFrom(state.queue);
  if (!track) return null;
  const playing = state.player?.playing ?? false;
  const liked = track.rating === 1;
  // A landscape screen is short, so the artwork gives way to keep the controls in view.
  const art = Math.min(width - 64, height * (embedded ? 0.32 : 0.38));
  const sleepLabel = sleep.remaining !== null ? sleepCountdownLabel(sleep.remaining) : sleep.timer.kind === "end" ? t("musicSleepEndOfSong") : null;
  const header = <View style={styles.player}>
    {lyricsOpen ? <MusicLyricsView api={api} session={session} t={t} track={track} height={art} />
      : <Pressable accessibilityRole="button" accessibilityLabel={t("musicLyrics")} onPress={() => setLyricsOpen(true)}><MusicArtwork api={api} url={track.thumbnail} size={art} radius={12} /></Pressable>}
    <View style={styles.copy}>
      <Text numberOfLines={2} style={styles.title}>{track.title}</Text>
      <Text numberOfLines={1} style={styles.artist}>{[track.artist, track.album].filter(Boolean).join(" · ")}</Text>
    </View>
    <Pressable accessibilityRole="adjustable" accessibilityLabel={`${durationLabel(position)} / ${durationLabel(duration)}`} style={styles.bar}
      onLayout={(event) => setBarWidth(Math.max(1, event.nativeEvent.layout.width))}
      onPress={(event) => { if (duration) session.seekTo((event.nativeEvent.locationX / barWidth) * duration); }}>
      <View style={styles.track}><View style={[styles.fill, { width: `${duration ? Math.min(100, (position / duration) * 100) : 0}%` }]} /></View>
    </Pressable>
    <View style={styles.times}>
      <Text style={styles.time}>{durationLabel(position) || "0:00"}</Text>
      <Text style={styles.time}>{durationLabel(duration)}</Text>
    </View>
    <View style={styles.controls}>
      <Control label={t("musicNotThis")} onPress={() => void session.dislike(track)}><MusicIcon name="dislike" color={phoneColors.text} /></Control>
      <Control label={t("musicPrevious")} onPress={() => session.previous()}><MusicIcon name="previous" color={phoneColors.text} size={28} /></Control>
      <Control primary size={68} label={playing ? t("musicPause") : t("musicPlay")} onPress={() => session.togglePlay()}>
        {state.player?.buffering && !playing ? <ActivityIndicator color={phoneColors.background} /> : <MusicIcon name={playing ? "pause" : "play"} color={phoneColors.background} size={32} />}
      </Control>
      <Control label={t("musicNext")} onPress={() => session.next()}><MusicIcon name="next" color={phoneColors.text} size={28} /></Control>
      <Control label={liked ? t("musicUnlike") : t("musicLike")} onPress={() => void session.like(track, !liked)}>
        <MusicIcon name={liked ? "liked" : "like"} color={liked ? phoneColors.accent : phoneColors.text} />
      </Control>
    </View>
    <View style={styles.extras}>
      <Pressable accessibilityRole="button" accessibilityLabel={`${t("sleepTimer")}: ${sleepLabel ?? t("sleepTimerOff")}`} onPress={() => setSleepSheet(true)} style={styles.sleep}>
        <MusicIcon name="sleep" color={sleepLabel ? phoneColors.accent : phoneColors.textMuted} size={18} />
        <Text style={[styles.sleepLabel, sleepLabel ? styles.sleepOn : null]}>{sleepLabel ?? t("sleepTimer")}</Text>
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityState={{ selected: lyricsOpen }} accessibilityLabel={t("musicLyrics")} onPress={() => setLyricsOpen(!lyricsOpen)} style={styles.sleep}>
        <MusicIcon name="lyrics" color={lyricsOpen ? phoneColors.accent : phoneColors.textMuted} size={18} />
        <Text style={[styles.sleepLabel, lyricsOpen ? styles.sleepOn : null]}>{t("musicLyrics")}</Text>
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel={t("musicAddToPlaylist")} onPress={() => onAddToPlaylist(track)} style={styles.sleep}>
        <MusicIcon name="queueAdd" color={phoneColors.textMuted} size={18} />
        <Text style={styles.sleepLabel}>{t("musicAddToPlaylist")}</Text>
      </Pressable>
    </View>
    {next.length ? <View style={styles.sectionRow}>
      <Text style={styles.section}>{t("musicUpNext")}</Text>
      <Pressable accessibilityRole="button" hitSlop={8} onPress={() => setEditing(!editing)}>
        <Text style={[styles.edit, editing && styles.sleepOn]}>{editing ? t("musicDoneEditing") : t("musicEditQueue")}</Text>
      </Pressable>
    </View> : null}
  </View>;
  // The app root already keeps clear of the system bars.
  return <View style={embedded ? styles.pane : styles.screen}>
    <View style={styles.top}>
      {embedded ? <View style={styles.topSpacer} />
        : <Pressable hitSlop={12} accessibilityRole="button" accessibilityLabel={t("close")} onPress={onClose}><MusicIcon name="down" color={phoneColors.text} size={28} /></Pressable>}
      <View style={styles.topCopy}>
        <Text style={styles.heading}>{t("musicNowPlaying")}</Text>
        <Text numberOfLines={1} style={styles.source}>{source ? t("musicFromAlbum").replace("{title}", source) : t("musicStation")}</Text>
      </View>
      <View style={styles.topSpacer} />
    </View>
    <FlatList data={next} keyExtractor={(entry) => entry.videoId} ListHeaderComponent={header} contentContainerStyle={styles.list}
      renderItem={({ item, index }) => {
        const at = first + index;
        return <MusicTrackRow api={api} track={item} onPress={(entry) => session.skipTo(entry.videoId)} menuExtras={{ onRemove: () => void session.removeUpcoming(at) }}
          trailing={editing ? <QueueEditControls t={t} first={index === 0} last={index === next.length - 1}
            onUp={() => void session.moveUpcoming(at, at - 1)} onDown={() => void session.moveUpcoming(at, at + 1)} onRemove={() => void session.removeUpcoming(at)} /> : undefined} />;
      }} />
    {sleepSheet ? <PhoneChoiceSheet<SleepTimerChoice> title={t("sleepTimer")} t={t} value={sleepTimerChoice(sleep.timer)}
      options={SLEEP_TIMER_CHOICES.map((value) => ({ value, label: value === "off" ? t("sleepTimerOff") : value === "end" ? t("musicSleepEndOfSong") : t("sleepTimerMinutes").replace("{count}", value) }))}
      onSelect={(value) => { setSleepTimer(value); setSleepSheet(false); }} onClose={() => setSleepSheet(false)} /> : null}
  </View>;
}


/** Up next while it is being edited: move a song up or down, or take it out. */
function QueueEditControls({ t, first, last, onUp, onDown, onRemove }: {
  t: Translate; first: boolean; last: boolean; onUp: () => void; onDown: () => void; onRemove: () => void;
}) {
  const button = (label: string, icon: "up" | "down" | "remove", onPress: () => void, disabled = false) =>
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled }} disabled={disabled} hitSlop={4} onPress={onPress}
      style={({ pressed }) => [styles.editButton, disabled && styles.disabled, pressed && styles.pressed]}>
      <MusicIcon name={icon} color={phoneColors.text} size={20} />
    </Pressable>;
  return <View style={styles.editControls}>
    {button(t("musicMoveUp"), "up", onUp, first)}
    {button(t("musicMoveDown"), "down", onDown, last)}
    {button(t("musicRemoveFromQueue"), "remove", onRemove)}
  </View>;
}
const styles = StyleSheet.create({
  control: { alignItems: "center", justifyContent: "center" },
  primary: { backgroundColor: phoneColors.text },
  pressed: { opacity: 0.6 },
  mini: { height: 60, flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 12, backgroundColor: phoneColors.surface, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: phoneColors.divider },
  miniProgress: { position: "absolute", top: 0, left: 0, height: 2, backgroundColor: phoneColors.accent },
  miniCopy: { flex: 1, gap: 1 },
  miniTitle: { ...phoneType.title, color: phoneColors.text },
  miniArtist: { ...phoneType.caption, color: phoneColors.textMuted },
  screen: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, backgroundColor: phoneColors.background },
  pane: { flex: 1, backgroundColor: phoneColors.surface },
  top: { height: 56, flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16 },
  heading: { ...phoneType.title, color: phoneColors.text },
  topSpacer: { width: 28 },
  topCopy: { flex: 1, alignItems: "center", gap: 1 },
  source: { ...phoneType.caption, color: phoneColors.textMuted },
  list: { paddingBottom: 16 },
  player: { alignItems: "center", paddingHorizontal: 24, paddingTop: 8 },
  copy: { alignSelf: "stretch", gap: 4, marginTop: 24 },
  title: { ...phoneType.heading, color: phoneColors.text },
  artist: { ...phoneType.body, fontSize: 15, color: phoneColors.textMuted },
  bar: { alignSelf: "stretch", paddingVertical: 12, marginTop: 12 },
  track: { height: 4, borderRadius: 2, backgroundColor: phoneColors.surfaceRaised, overflow: "hidden" },
  fill: { height: 4, backgroundColor: phoneColors.text },
  times: { alignSelf: "stretch", flexDirection: "row", justifyContent: "space-between" },
  time: { ...phoneType.caption, color: phoneColors.textMuted },
  controls: { alignSelf: "stretch", flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 16 },
  extras: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: 8, marginTop: 12 },
  sleep: { flexDirection: "row", alignItems: "center", gap: 6, padding: 10 },
  sleepLabel: { ...phoneType.caption, color: phoneColors.textMuted },
  sleepOn: { color: phoneColors.accent },
  sectionRow: { alignSelf: "stretch", flexDirection: "row", alignItems: "flex-end", justifyContent: "space-between", paddingTop: 24, paddingBottom: 6 },
  section: { ...phoneType.caption, fontWeight: "700", color: phoneColors.textMuted, textTransform: "uppercase", letterSpacing: 0.6 },
  edit: { ...phoneType.caption, fontWeight: "700", color: phoneColors.textMuted },
  editControls: { flexDirection: "row", gap: 2, marginRight: -8 },
  editButton: { width: 34, height: 36, alignItems: "center", justifyContent: "center" },
  disabled: { opacity: 0.3 },
});
