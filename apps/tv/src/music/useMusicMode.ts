import { useCallback, useEffect, useMemo, useState } from "react";
import { Linking } from "react-native";
import { loadPhoneMode, savePhoneMode, type PhoneMode } from "../devicePreferences";
import { deviceStore } from "../deviceStore";
import { musicPlayer } from "../musicPlayer";
import { OfflineMusicApi } from "./musicOfflineApi";
import { MusicSession } from "./musicSession";
import { musicDownloads } from "./useMusicDownloads";

/** The app-icon shortcut and the music notification open the app with this link. */
export const MUSIC_LINK = "ytzero://music";
export const isMusicLink = (url: string | null | undefined) => Boolean(url && /^ytzero:\/\/music\/?(?:[?#].*)?$/i.test(url));

type Options = {
  /** Phone layout on a device with the music player. */
  available: boolean;
  instanceUrl: string; accessToken?: string;
  profileId: number | undefined;
  /** Child profiles have no music mode. */
  isChild: boolean;
  /** The device's Incognito mode: songs played aren't recorded. */
  incognito: boolean;
  /** Whether the server has Alexa rooms this profile may control; null until it has answered. */
  roomAvailable: boolean | null;
};

/**
 * Which mode the phone app shows (videos, music or room), and the music station for the signed-in
 * profile. The station outlives switches between music and video mode, so
 * the queue is still there on the way back; starting a video pauses it.
 * Switching profile or signing out ends it, so music never carries over
 * into another profile.
 */
export function useMusicMode({ available, instanceUrl, accessToken, profileId, isChild, incognito, roomAvailable }: Options) {
  const [chosen, setChosen] = useState<PhoneMode>("video");
  const allowed = available && musicPlayer.available && !isChild && profileId !== undefined && Boolean(accessToken);
  // Room mode is offered once the server says it has rooms, and a device that left off in it stays there until the server says it has none.
  const roomPossible = available && !isChild && profileId !== undefined && Boolean(accessToken);
  const roomAllowed = roomPossible && roomAvailable !== false;
  const music = allowed && chosen === "music";
  const room = roomAllowed && chosen === "room";
  const mode: PhoneMode = music ? "music" : room ? "room" : "video";

  useEffect(() => {
    if (!available) return;
    let active = true;
    void loadPhoneMode(deviceStore).then((value) => { if (active) setChosen((current) => current === "video" ? value : current); }, () => {});
    const open = (url: string | null) => { if (active && isMusicLink(url)) setChosen("music"); };
    void Linking.getInitialURL().then(open, () => {});
    const subscription = Linking.addEventListener("url", (event) => open(event.url));
    return () => { active = false; subscription.remove(); };
  }, [available]);

  // Downloaded songs play from the phone, and the downloads stand in when the server can't be reached.
  const musicApi = useMemo(() => allowed ? new OfflineMusicApi(instanceUrl, accessToken, musicDownloads) : null, [accessToken, allowed, instanceUrl]);
  const [session, setSession] = useState<MusicSession | null>(null);
  useEffect(() => {
    if (!musicApi) { setSession(null); return; }
    const created = new MusicSession(musicApi);
    setSession(created);
    return () => { void created.stop().finally(() => created.dispose()); };
  }, [musicApi, profileId]);
  useEffect(() => { session?.setIncognito(incognito); }, [incognito, session]);

  const setMode = useCallback((value: PhoneMode) => {
    setChosen(value);
    void savePhoneMode(deviceStore, value).catch(() => {});
  }, []);
  const setMusic = useCallback((value: boolean) => setMode(value ? "music" : "video"), [setMode]);

  return { mode, music, room, canUseMusic: allowed, canUseRoom: roomPossible && roomAvailable === true, setMode, setMusic, musicApi, session };
}
