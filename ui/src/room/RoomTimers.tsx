/**
 * The room's Alexa timers on the tablet: a countdown beside the clock that
 * opens the whole house's list, and the same timers writ large on the idle
 * screen.
 *
 * Colour carries the state — green counting, red in the last minute and while
 * the Echo is sounding, amber held, grey gone off — and so does the text
 * beside it, so the state reads without relying on telling two hues apart.
 *
 * Nothing here can start or stop a timer. Amazon's notifications are readable
 * through Home Assistant but not writable, and a screen that could only cancel
 * what it cannot create would be a trap.
 */
import { Timer } from "lucide-react";
import { useI18n } from "../i18n";
import { Popover, ProgressBar } from "../components/ui";
import { deviceTimeZone } from "./roomState";
import { useNow } from "./useRoomState";
import type { RoomTimer } from "./roomApi";
import {
  formatTimerClock, liveTimers, timerEndedAt, timerLeftFraction, timerName, timerRemainingMs, timerState, timersByRoom,
  timerWhere, type TimerState,
} from "./timerDisplay";
import "./RoomTimers.css";

/**
 * How long a timer that has gone off keeps the pill, when nothing is counting.
 * The list holds them half an hour, but the bar is for what is happening now.
 */
const PILL_ENDED_MS = 5 * 60 * 1000;

/** How many timers the idle screen finds room for under the clock. */
const IDLE_TIMERS = 3;

/** The clock time a timer went off, in the tablet's own zone. */
function useEndedClock() {
  const { locale } = useI18n();
  return (at: number) => new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit", timeZone: deviceTimeZone() }).format(at);
}

/** The ring around the pill: one circle holding as much of itself as the timer has left. */
function TimerRing({ left }: { left: number | null }) {
  const circumference = 2 * Math.PI * 14;
  return <svg className="room-timer-ring" viewBox="0 0 32 32" aria-hidden="true">
    <circle className="room-timer-ring__track" cx="16" cy="16" r="14" />
    {left == null ? null : <circle className="room-timer-ring__run" cx="16" cy="16" r="14"
      strokeDasharray={circumference} strokeDashoffset={circumference * (1 - left)} />}
  </svg>;
}

/**
 * What the time column says: a countdown, that the Echo is sounding, or the
 * clock time it went off. A ringing timer shows no number — zero tells you
 * nothing you cannot hear, and the word is what you want.
 */
function useTimerTime() {
  const { t } = useI18n();
  const clock = useEndedClock();
  return (timer: RoomTimer, now: number, state: TimerState) => {
    if (state === "ringing") return t("roomTimerRinging");
    if (state !== "ended") return formatTimerClock(timerRemainingMs(timer, now) ?? 0);
    const at = timerEndedAt(timer);
    return at == null ? t("roomTimerEnded") : t("roomTimerEndedAt", { time: clock(at) });
  };
}

/** One timer in the list: its name, what it was set for, and what is left. */
function TimerRow({ timer, now, showWhere }: { timer: RoomTimer; now: number; showWhere: boolean }) {
  const { t } = useI18n();
  const time = useTimerTime();
  const state = timerState(timer, now);
  const name = timerName(timer, t("roomTimerUnnamed"));
  const where = showWhere ? timerWhere(timer) : null;
  return <li className={`room-timer-row room-timer-row--${state}`}>
    <div className="room-timer-row__line">
      <span className="room-timer-row__name">{name}</span>
      {where ? <span className="room-timer-row__where">{where}</span> : null}
      <span className="room-timer-row__times">
        {timer.durationMs ? <><span className="room-timer-row__total">{formatTimerClock(timer.durationMs)}</span><span className="room-timer-row__arrow" aria-hidden="true">→</span></> : null}
        <span className="room-timer-row__left">{time(timer, now, state)}</span>
      </span>
    </div>
    <ProgressBar className="room-timer-row__bar" value={(timerLeftFraction(timer, now) ?? 0) * 100} label={name} />
    {state === "paused" ? <span className="room-timer-row__note">{t("roomTimerPaused")}</span> : null}
  </li>;
}

function TimerGroup({ heading, timers, now, showWhere }: { heading: string; timers: RoomTimer[]; now: number; showWhere: boolean }) {
  if (timers.length === 0) return null;
  return <>
    <h3 className="room-timers__heading">{heading}</h3>
    <ul className="room-timers__list">
      {timers.map((timer) => <TimerRow key={timer.id} timer={timer} now={now} showWhere={showWhere} />)}
    </ul>
  </>;
}

/**
 * The countdown in the top bar.
 *
 * Any timer anywhere in the house puts it there; this room's comes first when
 * there is one, because that is the timer somebody set standing here, and
 * another room's is named so a bare countdown never leaves you guessing where
 * it is. A timer that has gone off takes the pill only when nothing is
 * counting, so a dead one never hides a live one. Nothing shows when no timer
 * runs, so the bar is as it was for all the hours that is true.
 */
export function RoomTimers({ timers, roomName }: { timers: RoomTimer[]; roomName: string }) {
  const { t } = useI18n();
  // A second's tick is only paid for while something counts down.
  const now = useNow(1000, timers.length > 0);
  const time = useTimerTime();
  const { here, elsewhere } = timersByRoom(timers, roomName, now);
  const live = [...liveTimers(here, now), ...liveTimers(elsewhere, now)];
  const justEnded = [...here, ...elsewhere].filter((timer) => {
    const at = timerEndedAt(timer);
    return at != null && now - at <= PILL_ENDED_MS;
  });
  /*
   * A timer sounding anywhere in the house takes the bar, even over one
   * counting down in this room: it is the only timer whose moment is now. Each
   * list already has its ringing timers first, so this finds the nearest one.
   */
  const soonest = live.find((timer) => timerState(timer, now) === "ringing") ?? live[0] ?? justEnded[0] ?? null;
  if (!soonest) return null;
  const state = timerState(soonest, now);
  const shown = time(soonest, now, state);
  const others = here.length + elsewhere.length - 1;
  // Only another room's needs saying: on its own tablet the room is already the name in the bar.
  const where = here.includes(soonest) ? null : timerWhere(soonest);
  const trigger = <button type="button" className={`room-timer-pill room-timer-pill--${state}`}
    aria-label={where ? t("roomTimersOpenElsewhere", { time: shown, room: where }) : t("roomTimersOpen", { time: shown })}>
    <span className="room-timer-pill__dial">
      <TimerRing left={timerLeftFraction(soonest, now)} />
      <Timer className="room-timer-pill__icon" aria-hidden="true" />
    </span>
    {where ? <span className="room-timer-pill__where">{where}</span> : null}
    <span className="room-timer-pill__time">{shown}</span>
    {others > 0 ? <span className="room-timer-pill__more">{t("roomTimersMore", { count: String(others) })}</span> : null}
  </button>;
  return <Popover trigger={trigger} title={t("roomTimersTitle")} align="end" placement="bottom" className="room-timers" rootClassName="room-timers__anchor">
    <TimerGroup heading={roomName} timers={here} now={now} showWhere={false} />
    <TimerGroup heading={t("roomTimersElsewhere")} timers={elsewhere} now={now} showWhere />
  </Popover>;
}

/**
 * The next few timers on the idle clock screen: dim, large, and only the ones
 * still counting or held. A clock face has no use for a timer that has already
 * gone off.
 */
export function RoomIdleTimers({ timers, roomName }: { timers: RoomTimer[]; roomName: string }) {
  const { t } = useI18n();
  const now = useNow(1000, timers.length > 0);
  const { here, elsewhere } = timersByRoom(timers, roomName, now);
  const next = [...liveTimers(here, now), ...liveTimers(elsewhere, now)].slice(0, IDLE_TIMERS);
  if (next.length === 0) return null;
  return <ul className="room-idle__timers">
    {next.map((timer) => {
      const state = timerState(timer, now);
      const where = timerWhere(timer);
      return <li key={timer.id} className={`room-idle__timer room-idle__timer--${state}`}>
        <span className="room-idle__timer-name">
          {timerName(timer, t("roomTimerUnnamed"))}
          {where && where.toLowerCase() !== roomName.trim().toLowerCase() ? <span className="room-idle__timer-where">{t("roomTimerWhere", { where })}</span> : null}
        </span>
        {/* The dotted run that carries the eye from the name to its own countdown; see the CSS. */}
        <span className="room-idle__timer-leader" aria-hidden="true" />
        <span className="room-idle__timer-time">
          {state === "ringing" ? t("roomTimerRinging") : state === "paused" ? t("roomTimerPaused") : formatTimerClock(timerRemainingMs(timer, now) ?? 0)}
        </span>
      </li>;
    })}
  </ul>;
}
