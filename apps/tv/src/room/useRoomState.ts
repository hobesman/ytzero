import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { ApiError } from "../api";
import { findRoom, pollDelay, roomFingerprint, settleControl, type PendingControl } from "../../../../shared/room/roomState";
import type { AlexaRooms, RoomApi, RoomTimer, SkillNames } from "./roomApi";

export type RoomsSnapshot = { rooms: AlexaRooms; receivedAt: number };
/** `amount` is the volume asked for, or for a seek the place, in the progress bar's milliseconds. */
export type RoomCommand = (room: string, action: PendingControl["action"], run: () => Promise<unknown>, amount?: number) => Promise<string | null>;

/** Whether the app is in front: room mode asks the server nothing while it is in the background. */
export function useAppActive(): boolean {
  const [active, setActive] = useState(() => AppState.currentState === "active");
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => setActive(state === "active"));
    return () => subscription.remove();
  }, []);
  return active;
}

/** The time now, updated every `intervalMs` while `enabled`. */
export function useNow(intervalMs: number, enabled = true): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!enabled) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [enabled, intervalMs]);
  return now;
}

/**
 * Every room's state, polled while the app is in front, and the commands sent
 * from it. A command stays pending, per room, until the rooms list shows its
 * effect or it times out. The same logic as the web room page's, from shared/.
 */
export function useRooms(api: RoomApi) {
  const active = useAppActive();
  const [snapshot, setSnapshot] = useState<RoomsSnapshot | null>(null);
  const [offline, setOffline] = useState(false);
  const [forbidden, setForbidden] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [controls, setControls] = useState<Record<string, PendingControl>>({});
  const snapshotRef = useRef<RoomsSnapshot | null>(null);

  const load = useCallback(async () => {
    try {
      const rooms = await api.rooms();
      const next = { rooms, receivedAt: Date.now() };
      snapshotRef.current = next;
      setSnapshot(next);
      setOffline(false);
    } catch (error) {
      if (error instanceof ApiError && error.status === 403) setForbidden(true);
      else setOffline(true);
    } finally {
      setAttempt((count) => count + 1);
    }
  }, [api]);

  // Each answer (or failure) settles waiting commands against it.
  useEffect(() => {
    setControls((current) => {
      const now = Date.now();
      let changed = false;
      const next: Record<string, PendingControl> = {};
      for (const [key, control] of Object.entries(current)) {
        const settled = settleControl(control, findRoom(snapshotRef.current?.rooms ?? null, key), now);
        if (settled) next[key] = settled;
        else changed = true;
      }
      return changed ? next : current;
    });
  }, [attempt]);

  const waiting = Object.keys(controls).length > 0;
  useEffect(() => {
    if (forbidden) return;
    const delay = pollDelay({ visible: active, idle: false, waiting });
    if (delay === null) return;
    // The first answer comes at once; after that, one poll follows the last.
    const timer = setTimeout(() => void load(), attempt === 0 ? 0 : delay);
    return () => clearTimeout(timer);
  }, [active, attempt, forbidden, load, waiting]);

  const command = useCallback<RoomCommand>(async (room, action, run, amount) => {
    const key = room.toLowerCase();
    const before = roomFingerprint(findRoom(snapshotRef.current?.rooms ?? null, room));
    setControls((current) => ({ ...current, [key]: { action, sentAt: Date.now(), ...(action === "volume" ? { volume: amount } : action === "seek" ? { target: amount } : {}), before } }));
    try {
      await run();
      void load();
      return null;
    } catch (error) {
      setControls((current) => {
        const { [key]: _removed, ...rest } = current;
        return rest;
      });
      return error instanceof Error ? error.message : String(error);
    }
  }, [load]);

  return { snapshot, offline, forbidden, controls, command, reload: load };
}

/** How often to ask for timers. The countdown runs on the phone's clock, so this only has to notice a new or cancelled timer. */
const TIMERS_POLL_MS = 10_000;

/**
 * The Alexa timers on the account, while the app is in front. Asking stops
 * for good when the server has no timers route or Home Assistant isn't
 * configured: that answer cannot change while the app runs.
 */
export function useRoomTimers(api: RoomApi): { timers: RoomTimer[]; off: boolean } {
  const active = useAppActive();
  const [timers, setTimers] = useState<RoomTimer[]>([]);
  const [off, setOff] = useState(false);
  useEffect(() => {
    if (!active || off) return;
    let live = true;
    const poll = async () => {
      try {
        const answer = await api.timers();
        if (!live) return;
        if (!answer.enabled) { setTimers([]); setOff(true); return; }
        setTimers(answer.timers ?? []);
      } catch (error) {
        if (!live) return;
        // A route this server doesn't have never will; anything else is worth another try.
        if (error instanceof ApiError && error.status === 404) setOff(true);
      }
    };
    void poll();
    const timer = setInterval(() => void poll(), TIMERS_POLL_MS);
    return () => { live = false; clearInterval(timer); };
  }, [active, api, off]);
  return { timers: off ? [] : timers, off };
}

/** The skills' spoken names for the source badge, asked once. */
export function useSkillNames(api: RoomApi): SkillNames {
  const [names, setNames] = useState<SkillNames>({ music: null, video: null, books: null, movies: null });
  useEffect(() => {
    let live = true;
    api.skillNames().then((answer) => { if (live) setNames(answer); }, () => {});
    return () => { live = false; };
  }, [api]);
  return names;
}
