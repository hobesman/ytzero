/**
 * The Alexa timers running on the account, for a wall tablet to show beside its
 * clock.
 *
 * Amazon has no API for a timer somebody set by voice: the Skills Kit's timers
 * are only the ones a skill made itself. What does see them is Home Assistant's
 * Alexa Media Player, which reads Amazon's own notifications endpoint and keeps
 * a `sensor.<echo>_next_timer` per Echo. Its `sorted_active` attribute holds
 * every running timer, not just the next one, so one template render collects
 * the lot.
 *
 * A template is how this reaches the device registry, which the REST API
 * doesn't expose: the timer sensor and the room's `media_player` belong to one
 * device, and that pairing is what maps a timer to a room (see
 * SPEAKER_GROUPS_TEMPLATE for the same trick).
 */
import type { HomeAssistantClient } from "./homeAssistant";

/** Counting down, held, or gone off. */
export type AlexaTimerStatus = "running" | "paused" | "ended";

/** One Alexa timer, as a screen shows it. */
export interface AlexaTimer {
  /** Amazon's own id, stable while the timer runs, so a screen can track one across polls. */
  id: string;
  /** The Echo's media_player entity, which is what maps the timer to a room; null when the device has none. */
  entity: string | null;
  /** The Echo's name in Home Assistant, such as "Kitchen Dot". */
  device: string | null;
  /** The name it was set with ("Alexa, set Cookie timer for 10 minutes"), or null when it was set without one. */
  label: string | null;
  status: AlexaTimerStatus;
  /** What it was set for, so a screen can show 30:00 → 15:46 and how far through it is. */
  durationMs: number | null;
  /**
   * When it fires, in epoch milliseconds. A screen counts down to this on its
   * own clock, so the countdown stays smooth and right between polls.
   */
  triggerTime: number | null;
  /** What is left on a paused timer, which has no trigger time to count to; null otherwise. */
  pausedMs: number | null;
  /** When it went off, for a timer that has: Amazon's trigger time, which it reaches and stops at. */
  endedAt: number | null;
}

/**
 * How long a timer that has gone off stays worth showing. Amazon keeps an
 * expired timer in its list for hours — the kitchen Echo had five — so a screen
 * that showed them all would be a logbook rather than a clock.
 */
export const ENDED_WINDOW_MS = 30 * 60 * 1000;

/**
 * Renders a JSON array of every timer each Echo knows about, each with its
 * Echo's name and media_player entity. `sorted_all` is the whole list, running
 * and expired alike; which of them are worth showing is decided here rather
 * than in Jinja, where the clock is Home Assistant's rather than ours.
 */
export const ALEXA_TIMERS_TEMPLATE = `{% set ns = namespace(out=[]) %}
{%- for s in states.sensor if s.entity_id.endswith('_next_timer') %}
{%- set rows = s.attributes.sorted_all | default([], true) %}
{%- if rows | count > 0 %}
{%- set d = device_id(s.entity_id) %}
{%- set mp = device_entities(d) | select('match', 'media_player\\.') | list | first %}
{%- for t in rows %}
{%- set ns.out = ns.out + [{'id': t.id, 'entity': mp, 'device': device_attr(d, 'name_by_user') or device_attr(d, 'name'), 'label': t.timerLabel, 'status': t.status, 'triggerTime': t.triggerTime, 'remainingTime': t.remainingTime, 'durationMs': t.originalDurationInMillis}] %}
{%- endfor %}
{%- endif %}
{%- endfor %}
{{- ns.out | tojson }}`;

/** A row of the template's JSON, before it is trusted. */
interface TimerRow {
  id?: unknown; entity?: unknown; device?: unknown; label?: unknown; status?: unknown;
  triggerTime?: unknown; remainingTime?: unknown; durationMs?: unknown;
}

const text = (value: unknown) => typeof value === "string" && value.trim() ? value.trim() : null;
const positive = (value: unknown) => typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;

/**
 * One row as a timer, or null when it is not one. Amazon sends 0 rather than
 * nothing for a time it has no value for, which is why these are "positive"
 * rather than merely finite.
 *
 * Amazon's own words are ON, PAUSED and OFF. ON covers both a timer counting
 * down and one sounding on its Echo — a timer that has reached its trigger
 * time stays ON, and in the running list, until somebody dismisses it, which
 * is what turns it OFF. So "running" here means ON, and whether that is a
 * countdown or a ringing Echo is a question about the time now, which the
 * screen watching the clock answers (see timerState).
 */
export function parseAlexaTimer(row: TimerRow): AlexaTimer | null {
  const id = text(row.id);
  if (!id) return null;
  const said = text(row.status)?.toUpperCase();
  const status: AlexaTimerStatus = said === "PAUSED" ? "paused" : said === "ON" ? "running" : "ended";
  const trigger = positive(row.triggerTime);
  return {
    id,
    entity: text(row.entity),
    device: text(row.device),
    label: text(row.label),
    status,
    durationMs: positive(row.durationMs),
    triggerTime: status === "running" ? trigger : null,
    pausedMs: status === "paused" ? positive(row.remainingTime) : null,
    endedAt: status === "ended" ? trigger : null,
  };
}

/**
 * The timers worth sending: the ones counting down or held, and the ones that
 * went off in the last half hour. An expired timer with no end time to show
 * cannot be placed in that window, so it is simply old news.
 */
export function currentAlexaTimers(timers: readonly AlexaTimer[], now: number, windowMs = ENDED_WINDOW_MS): AlexaTimer[] {
  return timers.filter((timer) => timer.status !== "ended" || (timer.endedAt != null && now - timer.endedAt <= windowMs));
}

/** Running first, soonest of them first; then the held ones; then what has ended, most recent first. */
export function sortAlexaTimers(timers: readonly AlexaTimer[]): AlexaTimer[] {
  const rank = { running: 0, paused: 1, ended: 2 } as const;
  return [...timers].sort((a, b) => rank[a.status] - rank[b.status]
    || (a.triggerTime ?? 0) - (b.triggerTime ?? 0)
    || (a.pausedMs ?? 0) - (b.pausedMs ?? 0)
    || (b.endedAt ?? 0) - (a.endedAt ?? 0)
    || a.id.localeCompare(b.id));
}

/**
 * Every running timer. Several tablets poll this every few seconds and they all
 * want the same answer, so one render is shared for a moment rather than asking
 * Home Assistant once per screen.
 */
export function createAlexaTimerReader(cacheMs = 5000) {
  let cached: { at: number; timers: AlexaTimer[] } | null = null;
  let inFlight: Promise<AlexaTimer[]> | null = null;
  return async function timers(client: HomeAssistantClient, now: number): Promise<AlexaTimer[]> {
    if (cached && now - cached.at < cacheMs) return cached.timers;
    // A second caller while the first is waiting joins it instead of asking again.
    if (inFlight) return inFlight;
    inFlight = (async () => {
      const rendered = await client.template<unknown>(ALEXA_TIMERS_TEMPLATE);
      const rows = Array.isArray(rendered) ? rendered : [];
      const parsed = rows.map((row) => parseAlexaTimer((row ?? {}) as TimerRow)).filter((timer): timer is AlexaTimer => timer !== null);
      const timers = sortAlexaTimers(currentAlexaTimers(parsed, now));
      cached = { at: now, timers };
      return timers;
    })();
    try {
      return await inFlight;
    } finally {
      inFlight = null;
    }
  };
}

/** The reader the routes use; a test makes its own. */
export const readAlexaTimers = createAlexaTimerReader();

/**
 * The timers with the room each belongs to, from the rooms' entities. A timer
 * on an Echo no room claims still shows, named by its device, so a timer set in
 * a room without a tablet isn't invisible everywhere.
 */
export function withRooms(timers: readonly AlexaTimer[], entities: ReadonlyMap<string, { room: string; entity: string }>): (AlexaTimer & { room: string | null })[] {
  const rooms = new Map<string, string>();
  for (const { room, entity } of entities.values()) rooms.set(entity.toLowerCase(), room);
  return timers.map((timer) => ({ ...timer, room: timer.entity ? rooms.get(timer.entity.toLowerCase()) ?? null : null }));
}
