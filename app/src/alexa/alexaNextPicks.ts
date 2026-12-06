import type { StoredMusicTrack } from "../music/musicCatalog";
import type { AlexaQueueRef } from "./alexaPlayback";

/** The song chosen to follow a stream, and its place in a room's queue when it comes from one. */
export interface AlexaNextPick {
  track: StoredMusicTrack;
  queue?: AlexaQueueRef;
}

/**
 * The song chosen to follow each playing stream. The music skill chooses it
 * when the stream starts rather than when Alexa asks for it near the end: a
 * fresh YouTube address can take 15 seconds to start serving, longer than the
 * warning Alexa gives, so the next song's audio is fetched while this one
 * plays. The room tablet's "up next" shows the choice before Alexa queues it.
 */
export interface AlexaNextPicks {
  /** The choice for a stream: still being made, made (null if there was none), or undefined if never started. */
  get: (userId: number, token: string) => Promise<AlexaNextPick | null> | undefined;
  /** The choice once made, for showing it. */
  peek: (userId: number, token: string) => AlexaNextPick | null;
  set: (userId: number, token: string, pick: Promise<AlexaNextPick | null>) => void;
  delete: (userId: number, token: string) => void;
  /**
   * The choice for a stream, made now if it never was: after a restart, a
   * song already playing has none until Alexa asks for the next one.
   */
  ensure: (userId: number, token: string) => Promise<AlexaNextPick | null> | undefined;
  /** How `ensure` makes a choice: the music skill's own. */
  setChooser: (choose: (userId: number, token: string) => void) => void;
}

/** Streams whose choice is kept: a few rooms' worth, with room to spare. */
const PICK_LIMIT = 64;

export function createAlexaNextPicks(): AlexaNextPicks {
  const picks = new Map<string, { promise: Promise<AlexaNextPick | null>; value: AlexaNextPick | null }>();
  const key = (userId: number, token: string) => `${userId}:${token}`;
  let chooser: ((userId: number, token: string) => void) | null = null;
  return {
    get: (userId, token) => picks.get(key(userId, token))?.promise,
    ensure: (userId, token) => {
      if (!picks.has(key(userId, token))) chooser?.(userId, token);
      return picks.get(key(userId, token))?.promise;
    },
    setChooser: (choose) => { chooser = choose; },
    peek: (userId, token) => picks.get(key(userId, token))?.value ?? null,
    set: (userId, token, promise) => {
      const id = key(userId, token);
      const entry = { promise, value: null as AlexaNextPick | null };
      picks.delete(id);
      picks.set(id, entry);
      while (picks.size > PICK_LIMIT) picks.delete(picks.keys().next().value!);
      void promise.then((value) => { entry.value = value; }, () => {});
    },
    delete: (userId, token) => { picks.delete(key(userId, token)); },
  };
}

/** The server's one set of choices, shared by the music skill and the room tablet's "up next". */
export const alexaNextPicks = createAlexaNextPicks();
