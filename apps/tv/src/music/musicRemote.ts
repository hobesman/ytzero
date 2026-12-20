import { createContext, useContext } from "react";
import type { MusicSession } from "./musicSession";

/**
 * What the music browse screens need to start playback: music mode's session,
 * or room mode's stand-in, which starts it on a room's Echo instead.
 * `enqueueTracks` where songs can be added to what plays.
 */
export type MusicStarter = Pick<MusicSession, "warm" | "start" | "playTracks"> & Partial<Pick<MusicSession, "enqueueTracks">>;

/**
 * True while the music screens browse for a room (room mode). They then show
 * the Alexa profile's music, so actions that would change a profile's own
 * library (save, add to a playlist, edit a playlist) or this phone's
 * downloads are hidden: they would act on the signed-in profile instead.
 */
export const MusicRoomRemoteContext = createContext(false);

export function useMusicRoomRemote(): boolean {
  return useContext(MusicRoomRemoteContext);
}
