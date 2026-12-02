import { describe, expect, test } from "bun:test";
import { Hono } from "hono";
import { alexaRoomRemote, roomRemotePath } from "./alexaRoomRemote";

const ALEXA = 7;
const ADULT = 2;
const CHILD = 3;

function app(alexaProfile: number | null = ALEXA) {
  const api = new Hono<{ Variables: { userId: number; profileAdmin?: boolean } }>();
  api.use("*", async (context, next) => {
    context.set("userId", Number(context.req.header("x-test-user") ?? 0));
    context.set("profileAdmin", true);
    await next();
  });
  api.use("*", alexaRoomRemote({ alexaProfile: async () => alexaProfile, isChild: async (userId) => userId === CHILD }));
  api.all("*", (context) => context.json({ userId: context.get("userId"), profileAdmin: context.get("profileAdmin") }));
  return async (method: string, path: string, user: number, room = true) => {
    const headers: Record<string, string> = { "x-test-user": String(user) };
    if (room) headers["X-YTZero-Room"] = "1";
    const response = await api.request(`http://local/api${path}`, { method, headers });
    return await response.json() as { userId: number; profileAdmin: boolean };
  };
}

describe("room remote", () => {
  test("the room page on an adult's phone acts as the Alexa profile", async () => {
    const request = app();
    expect((await request("GET", "/alexa/rooms", ADULT)).userId).toBe(ALEXA);
    expect((await request("POST", "/alexa/rooms/Kitchen", ADULT)).userId).toBe(ALEXA);
    expect((await request("GET", "/music/library", ADULT)).userId).toBe(ALEXA);
    expect((await request("GET", "/feed", ADULT)).userId).toBe(ALEXA);
    expect((await request("GET", "/channel-playlists/PL1/videos", ADULT)).userId).toBe(ALEXA);
  });

  test("never carries delegated admin over to the Alexa profile", async () => {
    expect((await app()("GET", "/alexa/rooms", ADULT)).profileAdmin).toBe(false);
  });

  test("without the header, the signed-in profile stays", async () => {
    expect((await app()("GET", "/alexa/rooms", ADULT, false)).userId).toBe(ADULT);
  });

  test("everything outside the room page's needs stays with the signed-in profile", async () => {
    const request = app();
    expect((await request("GET", "/settings", ADULT)).userId).toBe(ADULT);
    expect((await request("POST", "/auth/session/renew", ADULT)).userId).toBe(ADULT);
    expect((await request("POST", "/channels", ADULT)).userId).toBe(ADULT);
    expect((await request("PUT", "/channel-playlists/PL1/follow", ADULT)).userId).toBe(ADULT);
    expect((await request("POST", "/music/stations", ADULT)).userId).toBe(ADULT);
  });

  test("a child profile and a signed-out request keep their own identity", async () => {
    const request = app();
    expect((await request("GET", "/alexa/rooms", CHILD)).userId).toBe(CHILD);
    expect((await request("GET", "/alexa/rooms", 0)).userId).toBe(0);
  });

  test("does nothing when the Alexa skills aren't set up", async () => {
    expect((await app(null)("GET", "/alexa/rooms", ADULT)).userId).toBe(ADULT);
  });

  test("paths", () => {
    expect(roomRemotePath("DELETE", "/alexa/devices")).toBe(true);
    expect(roomRemotePath("HEAD", "/in-progress")).toBe(true);
    expect(roomRemotePath("GET", "/search/youtube")).toBe(true);
    expect(roomRemotePath("GET", "/channels/recent")).toBe(false);
    expect(roomRemotePath("GET", "/feed-builder")).toBe(false);
    expect(roomRemotePath("GET", "/alexa")).toBe(false);
  });
});
