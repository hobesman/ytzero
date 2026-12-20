import { useEffect, useState } from "react";
import { RoomApi } from "./roomApi";

/**
 * Whether room mode has anything to control: the server answers the rooms
 * list for this profile and has at least one room. Null until it answers;
 * false for a child profile (the server refuses it), a server without the
 * Alexa skills, or one with no rooms yet. Asked once per profile.
 */
export function useRoomAvailable(instanceUrl: string | null | undefined, accessToken: string | undefined, profileId: number | undefined, isChild: boolean): boolean | null {
  const [available, setAvailable] = useState<boolean | null>(null);
  useEffect(() => {
    setAvailable(null);
    if (!instanceUrl || !accessToken || profileId === undefined) return;
    if (isChild) { setAvailable(false); return; }
    let live = true;
    new RoomApi(instanceUrl, accessToken).rooms().then(
      (answer) => { if (live) setAvailable(answer.rooms.length > 0); },
      // Unreachable is not "no rooms": a phone that left off in room mode keeps it and shows the offline state there.
      (error: unknown) => { if (live && (error as { status?: number })?.status !== undefined) setAvailable(false); },
    );
    return () => { live = false; };
  }, [accessToken, instanceUrl, isChild, profileId]);
  return available;
}
