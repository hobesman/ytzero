import { useEffect, useState } from "react";
import { api, type ChannelSyncJob } from "../api";

/** How often to ask whether the sync is done, and when to stop waiting for it. */
const POLL_MS = 2_000;
const GIVE_UP_MS = 90_000;

/**
 * Whether the sync this page started is still going. The server reports the
 * profile's latest sync job: another one having started since, or none at all,
 * means this one is over.
 */
export function syncStillRunning(job: Pick<ChannelSyncJob, "id" | "status"> | null, startedId: string): boolean {
  return Boolean(job && job.id === startedId && job.status === "running");
}

/**
 * Fetches a channel the profile doesn't follow from YouTube when the room
 * opens it: the quick pass the channel page runs, which saves its latest
 * uploads without subscribing to it. `version` moves on when the sync ends,
 * for the video list to load again, and `checks` each time the page asks how
 * it is going: the uploads are saved in the first moment of a sync that then
 * takes a while longer, so an empty list can look again rather than wait. A channel synced in the last few minutes
 * is skipped by the server, and the list is already as fresh as it gets.
 */
export function useRoomChannelSync(channelId: string, enabled: boolean): { syncing: boolean; version: number; checks: number } {
  const [syncing, setSyncing] = useState(false);
  const [version, setVersion] = useState(0);
  const [checks, setChecks] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    let timer = 0;
    const finish = () => {
      if (cancelled) return;
      setSyncing(false);
      setVersion((value) => value + 1);
    };
    setSyncing(true);
    api.syncChannel(channelId, { mode: "recent", automatic: true }).then((result) => {
      const job = result.job;
      if (!job) { finish(); return; }
      const until = Date.now() + GIVE_UP_MS;
      const check = () => {
        if (cancelled) return;
        api.channelSyncJob().then((status) => {
          if (cancelled) return;
          setChecks((value) => value + 1);
          if (syncStillRunning(status.job, job.id) && Date.now() < until) timer = window.setTimeout(check, POLL_MS);
          else finish();
        }, finish);
      };
      timer = window.setTimeout(check, POLL_MS);
    }, finish);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [channelId, enabled]);
  return { syncing, version, checks };
}
