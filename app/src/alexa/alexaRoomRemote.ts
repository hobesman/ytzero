import type { Context, MiddlewareHandler } from "hono";
import { isChildUser } from "../childTime";
import { alexaConfig, resolveAlexaProfile } from "./alexaConfig";

/**
 * The room page (`/room/...`) controls the Echos, whose rooms, queues and
 * library belong to the profile in YTZERO_ALEXA_PROFILE. A wall tablet signs in
 * as that profile; a phone stays signed in as its owner. So the room page marks
 * its requests with this header, and for any signed-in adult profile they run as
 * the Alexa profile instead: a phone can remote-control the Echo without
 * signing out.
 *
 * Only what the room page needs is switched: the room routes, and the reads its
 * Music and Videos tabs make. Everything else (settings, the session's own
 * renewal, any other write) stays with the signed-in profile.
 */
export const ROOM_REMOTE_HEADER = "x-ytzero-room";

/** Every method: the rooms, their controls, queues, books and Plex. */
const ANY_METHOD = /^\/alexa\//;

/** Reads only: the Music tab's catalogue and the Videos tab's lists. */
const READS = [
  /^\/music\//,
  /^\/feed$/,
  /^\/in-progress$/,
  /^\/search\/youtube$/,
  /^\/channels$/,
  /^\/channel-playlists\/[^/]+(\/videos)?$/,
];

/** Whether a request to this API path (without `/api`) may run as the Alexa profile. */
export function roomRemotePath(method: string, path: string): boolean {
  if (ANY_METHOD.test(path)) return true;
  const upper = method.toUpperCase();
  return (upper === "GET" || upper === "HEAD") && READS.some((pattern) => pattern.test(path));
}

type RoomRemoteEnvironment = { Variables: { userId: number; profileAdmin?: boolean } };

export interface RoomRemoteDependencies {
  /** The Alexa profile's ID, or null when the skills aren't set up or it doesn't exist. */
  alexaProfile?: () => Promise<number | null>;
  isChild?: (userId: number) => Promise<boolean>;
}

async function defaultAlexaProfile(): Promise<number | null> {
  const config = alexaConfig();
  return "disabled" in config ? null : await resolveAlexaProfile(config.profile);
}

/** Runs after authentication has set the signed-in profile's userId. */
export function alexaRoomRemote(dependencies: RoomRemoteDependencies = {}): MiddlewareHandler<RoomRemoteEnvironment> {
  const alexaProfile = dependencies.alexaProfile ?? defaultAlexaProfile;
  const isChild = dependencies.isChild ?? isChildUser;
  return async (context: Context<RoomRemoteEnvironment>, next) => {
    if (context.req.header(ROOM_REMOTE_HEADER) !== "1") return next();
    const signedIn = context.get("userId");
    if (!signedIn || signedIn <= 0) return next();
    const path = new URL(context.req.url).pathname.replace(/^\/api/, "");
    if (!roomRemotePath(context.req.method, path)) return next();
    // A child profile keeps its own identity, and the room routes refuse it as before.
    if (await isChild(signedIn)) return next();
    const target = await alexaProfile();
    if (target == null || target === signedIn) return next();
    context.set("userId", target);
    // Never carry the signed-in profile's delegated admin over to another profile.
    context.set("profileAdmin", false);
    return next();
  };
}
