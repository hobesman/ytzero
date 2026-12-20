/** Device-only preferences; never sent to the instance or included in its backups. */
export const OPEN_DETAILS_KEY = "ytzero.tv.open-details";
type Store = { getItemAsync(key: string): Promise<string | null>; setItemAsync(key: string, value: string): Promise<void> };
export const loadOpenDetails = async (store: Store, legacy?: Store): Promise<boolean> => {
  let value = await store.getItemAsync(OPEN_DETAILS_KEY);
  if (value === null && legacy) {
    value = await legacy.getItemAsync(OPEN_DETAILS_KEY);
    if (value === "true" || value === "false") await store.setItemAsync(OPEN_DETAILS_KEY, value);
  }
  return value === "true";
};
export const saveOpenDetails = (store: Store, value: boolean): Promise<void> => store.setItemAsync(OPEN_DETAILS_KEY, String(value));
export const shouldPlayVideo = (openDetails: boolean, explicit?: boolean): boolean => explicit ?? !openDetails;

/** The phone layout (Android phones only). Unset follows the device: on for phones; an explicit choice wins. */
export const PHONE_LAYOUT_KEY = "ytzero.tv.phone-layout";
export const loadPhoneLayout = async (store: Store, deviceDefault: boolean): Promise<boolean> => {
  const value = await store.getItemAsync(PHONE_LAYOUT_KEY);
  return value === "true" ? true : value === "false" ? false : deviceDefault;
};
export const savePhoneLayout = (store: Store, value: boolean): Promise<void> => store.setItemAsync(PHONE_LAYOUT_KEY, String(value));

/** Phones: whether the app opens in music mode, the last mode used on this device. */
export const MUSIC_MODE_KEY = "ytzero.phone.music-mode";
export const loadMusicMode = async (store: Store): Promise<boolean> => (await store.getItemAsync(MUSIC_MODE_KEY)) === "true";
export const saveMusicMode = (store: Store, value: boolean): Promise<void> => store.setItemAsync(MUSIC_MODE_KEY, String(value));

/** Phones: the three modes: videos, music, and room (a remote for the Alexa rooms). */
export type PhoneMode = "video" | "music" | "room";
/** Phones: the mode the app opens in, the last one used on this device. Older builds kept only MUSIC_MODE_KEY. */
export const PHONE_MODE_KEY = "ytzero.phone.mode";
export const loadPhoneMode = async (store: Store): Promise<PhoneMode> => {
  const value = await store.getItemAsync(PHONE_MODE_KEY);
  if (value === "video" || value === "music" || value === "room") return value;
  return await loadMusicMode(store) ? "music" : "video";
};
/** Keeps MUSIC_MODE_KEY in step too, so an older build installed over this one opens in music mode when it should. */
export const savePhoneMode = async (store: Store, mode: PhoneMode): Promise<void> => {
  await store.setItemAsync(PHONE_MODE_KEY, mode);
  await saveMusicMode(store, mode === "music");
};

/** Phones: the room room mode opens on, the last one chosen on this device. */
export const ROOM_KEY = "ytzero.phone.room";
export const loadRoom = async (store: Store): Promise<string | null> => (await store.getItemAsync(ROOM_KEY))?.trim() || null;
export const saveRoom = (store: Store, room: string): Promise<void> => store.setItemAsync(ROOM_KEY, room);

/**
 * Android phones and tablets: hold the phone layout in landscape, with side navigation and music's
 * player beside what is browsed (car screens, a tablet on a stand). Off unless chosen.
 */
export const LANDSCAPE_LAYOUT_KEY = "ytzero.phone.landscape-layout";
export const loadLandscapeLayout = async (store: Store): Promise<boolean> => (await store.getItemAsync(LANDSCAPE_LAYOUT_KEY)) === "true";
export const saveLandscapeLayout = (store: Store, value: boolean): Promise<void> => store.setItemAsync(LANDSCAPE_LAYOUT_KEY, String(value));
