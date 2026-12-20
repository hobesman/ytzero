/**
 * The house's Alexa timers in room mode: a countdown chip in the top bar and a
 * tab with every timer, this room's first.
 *
 * Colour carries the state (counting, last minute or ringing, held, gone off)
 * and so does the text beside it. Nothing here starts or stops a timer: Amazon's
 * timers are readable through Home Assistant but not writable.
 */
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { localeTags, type Translate } from "../i18n";
import { TvEmptyState } from "../components/TvEmptyState";
import { PhoneSectionTitle } from "../phone/PhoneList";
import { phoneColors, phoneType } from "../phone/phoneTheme";
import type { Language } from "../types";
import {
  formatTimerClock, liveTimers, timerEndedAt, timerLeftFraction, timerName, timerRemainingMs, timerState, timersByRoom, timerWhere, type TimerState,
} from "../../../../shared/room/timerDisplay";
import type { RoomTimer } from "./roomApi";
import { RoomIcon } from "./RoomIcon";
import { fillRoom } from "./roomMessages";
import { useNow } from "./useRoomState";

const STATE_COLORS: Record<TimerState, string> = {
  running: "#4caf7a", soon: phoneColors.danger, ringing: phoneColors.danger, paused: "#e0a43a", ended: phoneColors.textMuted,
};

/** What the time column says: a countdown, that the Echo is sounding, or the clock time it went off. */
function timerTime(timer: RoomTimer, now: number, state: TimerState, t: Translate, language: Language): string {
  if (state === "ringing") return t("roomTimerRinging");
  if (state !== "ended") return formatTimerClock(timerRemainingMs(timer, now) ?? 0);
  const at = timerEndedAt(timer);
  if (at == null) return t("roomTimerEnded");
  return fillRoom(t("roomTimerEndedAt"), { time: new Intl.DateTimeFormat(localeTags[language], { hour: "numeric", minute: "2-digit" }).format(at) });
}

function TimerRow({ timer, now, showWhere, t, language }: { timer: RoomTimer; now: number; showWhere: boolean; t: Translate; language: Language }) {
  const state = timerState(timer, now);
  const name = timerName(timer, t("roomTimerUnnamed"));
  const where = showWhere ? timerWhere(timer) : null;
  const left = timerLeftFraction(timer, now) ?? 0;
  const color = STATE_COLORS[state];
  return <View style={styles.row} accessible accessibilityLabel={[name, where, timerTime(timer, now, state, t, language), state === "paused" ? t("roomTimerPaused") : null].filter(Boolean).join(", ")}>
    <View style={styles.line}>
      <Text numberOfLines={1} style={styles.name}>{name}</Text>
      {where ? <Text numberOfLines={1} style={styles.where}>{where}</Text> : null}
      <View style={styles.spacer} />
      {timer.durationMs ? <Text style={styles.total}>{formatTimerClock(timer.durationMs)} →</Text> : null}
      <Text style={[styles.left, { color }]}>{timerTime(timer, now, state, t, language)}</Text>
    </View>
    <View style={styles.track}><View style={[styles.fill, { width: `${left * 100}%`, backgroundColor: color }]} /></View>
    {state === "paused" ? <Text style={styles.note}>{t("roomTimerPaused")}</Text> : null}
  </View>;
}

/** The Timers tab: this room's timers, then the rest of the house's. */
export function RoomTimersScreen({ timers, off, roomName, t, language }: { timers: RoomTimer[]; off: boolean; roomName: string; t: Translate; language: Language }) {
  const now = useNow(1000, timers.length > 0);
  const { here, elsewhere } = timersByRoom(timers, roomName, now);
  if (off) return <TvEmptyState compact icon="watchlist" title={t("roomTimersOff")} />;
  if (!here.length && !elsewhere.length) return <TvEmptyState compact icon="watchlist" title={t("roomTimersNone")} description={t("roomTimersNoneHint")} />;
  return <ScrollView contentContainerStyle={styles.screen}>
    {here.length ? <><PhoneSectionTitle title={roomName} />{here.map((timer) => <TimerRow key={timer.id} timer={timer} now={now} showWhere={false} t={t} language={language} />)}</> : null}
    {elsewhere.length ? <><PhoneSectionTitle title={t("roomTimersElsewhere")} />{elsewhere.map((timer) => <TimerRow key={timer.id} timer={timer} now={now} showWhere t={t} language={language} />)}</> : null}
  </ScrollView>;
}

/**
 * The countdown in the top bar: a timer ringing anywhere first, else the
 * soonest, this room's ahead of the others. Nothing shows when no timer runs.
 */
export function RoomTimerChip({ timers, roomName, t, language, onPress }: { timers: RoomTimer[]; roomName: string; t: Translate; language: Language; onPress: () => void }) {
  const now = useNow(1000, timers.length > 0);
  const { here, elsewhere } = timersByRoom(timers, roomName, now);
  const live = [...liveTimers(here, now), ...liveTimers(elsewhere, now)];
  const soonest = live.find((timer) => timerState(timer, now) === "ringing") ?? live[0] ?? null;
  if (!soonest) return null;
  const state = timerState(soonest, now);
  const where = here.includes(soonest) ? null : timerWhere(soonest);
  const shown = timerTime(soonest, now, state, t, language);
  return <Pressable accessibilityRole="button" accessibilityLabel={`${t("roomTimersTitle")}: ${[where, shown].filter(Boolean).join(", ")}`} onPress={onPress}
    hitSlop={6} style={({ pressed }) => [styles.chip, { borderColor: STATE_COLORS[state] }, pressed && styles.pressed]}>
    <RoomIcon name="timer" color={STATE_COLORS[state]} size={16} />
    <Text numberOfLines={1} style={[styles.chipText, { color: STATE_COLORS[state] }]}>{where ? `${where} · ${shown}` : shown}</Text>
  </Pressable>;
}

const styles = StyleSheet.create({
  screen: { paddingBottom: 24 },
  row: { paddingHorizontal: 16, paddingVertical: 10, gap: 6 },
  line: { flexDirection: "row", alignItems: "baseline", gap: 8 },
  name: { ...phoneType.title, color: phoneColors.text, flexShrink: 1 },
  where: { ...phoneType.caption, color: phoneColors.textMuted, flexShrink: 1 },
  spacer: { flex: 1 },
  total: { ...phoneType.caption, color: phoneColors.textMuted },
  left: { ...phoneType.section, fontVariant: ["tabular-nums"] },
  track: { height: 4, borderRadius: 2, backgroundColor: phoneColors.surfaceRaised, overflow: "hidden" },
  fill: { height: 4 },
  note: { ...phoneType.caption, color: phoneColors.textMuted },
  chip: { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 8, height: 28, borderRadius: 14, borderWidth: 1.5, maxWidth: 150 },
  chipText: { ...phoneType.caption, fontWeight: "700", fontVariant: ["tabular-nums"], flexShrink: 1 },
  pressed: { opacity: 0.6 },
});
