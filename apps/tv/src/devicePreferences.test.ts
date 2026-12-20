import { describe, expect, test } from "bun:test";
import { loadPhoneMode, loadRoom, PHONE_MODE_KEY, ROOM_KEY, savePhoneMode, saveRoom } from "./devicePreferences";
import { LANDSCAPE_LAYOUT_KEY, loadLandscapeLayout, saveLandscapeLayout, loadMusicMode,loadOpenDetails, loadPhoneLayout, MUSIC_MODE_KEY, OPEN_DETAILS_KEY, saveMusicMode, PHONE_LAYOUT_KEY, saveOpenDetails, savePhoneLayout, shouldPlayVideo } from "./devicePreferences";

describe("device thumbnail preference", () => {
  test("defaults to playback and persists the optional details choice only on this device", async () => {
    const values = new Map<string, string>();
    const store = { getItemAsync: async (key: string) => values.get(key) ?? null, setItemAsync: async (key: string, value: string) => { values.set(key, value); } };
    expect(await loadOpenDetails(store)).toBe(false);
    await saveOpenDetails(store, true);
    expect(await loadOpenDetails(store)).toBe(true);
    expect([...values.keys()]).toEqual([OPEN_DETAILS_KEY]);
    await saveOpenDetails(store, false);
    expect(await loadOpenDetails(store)).toBe(false);
    values.set(OPEN_DETAILS_KEY, "invalid");
    expect(await loadOpenDetails(store)).toBe(false);
  });
  test("explicit Play and Details actions override the preference", () => {
    expect(shouldPlayVideo(false)).toBe(true);
    expect(shouldPlayVideo(true)).toBe(false);
    for (const preference of [true, false]) {
      expect(shouldPlayVideo(preference, true)).toBe(true);
      expect(shouldPlayVideo(preference, false)).toBe(false);
    }
  });
  test("migrates the old device choice when adopting the shared tvOS Keychain", async () => {
    let shared: string | null = null;
    const store = { getItemAsync: async () => shared, setItemAsync: async (_key: string, value: string) => { shared = value; } };
    const legacy = { getItemAsync: async () => "true", setItemAsync: async () => {} };
    expect(await loadOpenDetails(store, legacy)).toBe(true);
    await saveOpenDetails(store, false);
    expect(await loadOpenDetails(store, legacy)).toBe(false);
  });
  test("storage errors propagate so settings cannot claim an unsaved change", async () => {
    await expect(saveOpenDetails({ getItemAsync: async () => null, setItemAsync: async () => { throw new Error("unavailable"); } }, true)).rejects.toThrow("unavailable");
  });
});

describe("phone layout", () => {
  test("follows the device until chosen, then persists only on this device", async () => {
    const values = new Map<string, string>();
    const store = { getItemAsync: async (key: string) => values.get(key) ?? null, setItemAsync: async (key: string, value: string) => { values.set(key, value); } };
    expect(await loadPhoneLayout(store, true)).toBe(true);
    expect(await loadPhoneLayout(store, false)).toBe(false);
    await savePhoneLayout(store, false);
    expect(await loadPhoneLayout(store, true)).toBe(false);
    await savePhoneLayout(store, true);
    expect(await loadPhoneLayout(store, false)).toBe(true);
    expect([...values.keys()]).toEqual([PHONE_LAYOUT_KEY]);
    values.set(PHONE_LAYOUT_KEY, "yes");
    expect(await loadPhoneLayout(store, true)).toBe(true);
  });
});

describe("music mode", () => {
  test("is off until chosen and remembers the last mode on this device", async () => {
    const values = new Map<string, string>();
    const store = { getItemAsync: async (key: string) => values.get(key) ?? null, setItemAsync: async (key: string, value: string) => { values.set(key, value); } };
    expect(await loadMusicMode(store)).toBe(false);
    await saveMusicMode(store, true);
    expect(await loadMusicMode(store)).toBe(true);
    await saveMusicMode(store, false);
    expect(await loadMusicMode(store)).toBe(false);
    expect([...values.keys()]).toEqual([MUSIC_MODE_KEY]);
  });
});

describe("phone mode", () => {
  const memoryStore = () => {
    const values = new Map<string, string>();
    return { values, store: { getItemAsync: async (key: string) => values.get(key) ?? null, setItemAsync: async (key: string, value: string) => { values.set(key, value); } } };
  };

  test("opens in video mode until a mode is chosen", async () => {
    const { store } = memoryStore();
    expect(await loadPhoneMode(store)).toBe("video");
  });

  test("reads an older build's music mode choice", async () => {
    const { values, store } = memoryStore();
    values.set(MUSIC_MODE_KEY, "true");
    expect(await loadPhoneMode(store)).toBe("music");
  });

  test("remembers room mode, and keeps the older music flag in step", async () => {
    const { values, store } = memoryStore();
    await savePhoneMode(store, "music");
    expect(await loadPhoneMode(store)).toBe("music");
    expect(values.get(MUSIC_MODE_KEY)).toBe("true");
    await savePhoneMode(store, "room");
    expect(await loadPhoneMode(store)).toBe("room");
    expect(values.get(MUSIC_MODE_KEY)).toBe("false");
    values.set(PHONE_MODE_KEY, "nonsense");
    expect(await loadPhoneMode(store)).toBe("video");
  });

  test("remembers the room, ignoring a blank one", async () => {
    const { values, store } = memoryStore();
    expect(await loadRoom(store)).toBeNull();
    await saveRoom(store, "Kitchen");
    expect(await loadRoom(store)).toBe("Kitchen");
    values.set(ROOM_KEY, "  ");
    expect(await loadRoom(store)).toBeNull();
  });
});

describe("landscape layout", () => {
  test("is off until chosen, and an invalid value reads as off", async () => {
    const values = new Map<string, string>();
    const store = { getItemAsync: async (key: string) => values.get(key) ?? null, setItemAsync: async (key: string, value: string) => { values.set(key, value); } };
    expect(await loadLandscapeLayout(store)).toBe(false);
    await saveLandscapeLayout(store, true);
    expect(await loadLandscapeLayout(store)).toBe(true);
    await saveLandscapeLayout(store, false);
    expect(await loadLandscapeLayout(store)).toBe(false);
    values.set(LANDSCAPE_LAYOUT_KEY, "sideways");
    expect(await loadLandscapeLayout(store)).toBe(false);
    expect([...values.keys()]).toEqual([LANDSCAPE_LAYOUT_KEY]);
  });
});
