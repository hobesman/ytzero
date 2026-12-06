/** Keeps a screen's view of the account's Alexa timers current. */
import { useEffect, useState } from "react";
import { ApiError } from "../apiHttp";
import { roomApi, type RoomTimer } from "./roomApi";

/** How often to ask. The countdown runs on the tablet's clock, so this only has to notice a new or cancelled timer. */
const POLL_MS = 10_000;

/**
 * The timers running on the account.
 *
 * Asking stops for good when the server has no timers route or Home Assistant
 * isn't configured: an older server or a house without the bridge shouldn't be
 * polled all night for an answer that cannot change.
 */
export function useRoomTimers(enabled = true): RoomTimer[] {
  const [timers, setTimers] = useState<RoomTimer[]>([]);
  const [off, setOff] = useState(false);

  useEffect(() => {
    if (!enabled || off) return;
    let live = true;
    const poll = async () => {
      try {
        const answer = await roomApi.timers();
        if (!live) return;
        if (!answer.enabled) {
          setTimers([]);
          setOff(true);
          return;
        }
        setTimers(answer.timers ?? []);
      } catch (error) {
        if (!live) return;
        // A route this server doesn't have never will; anything else is worth another try.
        if (error instanceof ApiError && error.status === 404) setOff(true);
        else setTimers([]);
      }
    };
    void poll();
    const timer = window.setInterval(() => void poll(), POLL_MS);
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, [enabled, off]);

  return off ? [] : timers;
}
