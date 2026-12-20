import { afterEach, describe, expect, test } from "bun:test";

const values = new Map<string, string>();
Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: {
  getItem: (key: string) => values.get(key) ?? null,
  setItem: (key: string, value: string) => values.set(key, value),
  removeItem: (key: string) => values.delete(key),
} });
const queue = await import("./sessionPlayQueue");

afterEach(() => { values.clear(); queue.clearSessionPlayQueue(); });

describe("session play queue", () => {
  test("keeps order, ignores duplicates and exposes a session context", () => {
    expect(queue.addToSessionPlayQueue({ video_id: "first000001", title: "First", thumbnail: "one", channel_title: "A" })).toBe(true);
    expect(queue.addToSessionPlayQueue({ video_id: "second00002", title: "Second", thumbnail: "two", channel_title: "B" })).toBe(true);
    expect(queue.addToSessionPlayQueue({ video_id: "first000001", title: "Changed", thumbnail: "", channel_title: "" })).toBe(false);
    expect(queue.sessionPlayQueueContext()).toEqual({ version: 1, kind: "session", ids: ["first000001", "second00002"] });
    expect(queue.sessionPlayQueueItems().map((item) => item.title)).toEqual(["First", "Second"]);
  });
  test("play next goes after the open video, or first", () => {
    const add = (video_id: string) => queue.addToSessionPlayQueue({ video_id, title: "", thumbnail: "", channel_title: "" });
    const next = (video_id: string) => queue.playNextInSessionPlayQueue({ video_id, title: "", thumbnail: "", channel_title: "" });
    const ids = () => queue.sessionPlayQueueItems().map((item) => item.video_id);
    add("aaaaaaaaaaa"); add("bbbbbbbbbbb");
    expect(next("ccccccccccc")).toBe(true);
    expect(ids()).toEqual(["ccccccccccc", "aaaaaaaaaaa", "bbbbbbbbbbb"]);
    queue.setSessionPlayQueuePlaying("aaaaaaaaaaa");
    // Already queued: it moves, right after the open one.
    expect(next("bbbbbbbbbbb")).toBe(true);
    expect(ids()).toEqual(["ccccccccccc", "aaaaaaaaaaa", "bbbbbbbbbbb"]);
    expect(next("ccccccccccc")).toBe(true);
    expect(ids()).toEqual(["aaaaaaaaaaa", "ccccccccccc", "bbbbbbbbbbb"]);
    expect(next("aaaaaaaaaaa")).toBe(false);
    queue.setSessionPlayQueuePlaying(null);
  });
  test("removes and clears items", () => {
    queue.addToSessionPlayQueue({ video_id: "first000001", title: "First", thumbnail: "", channel_title: "" });
    queue.removeFromSessionPlayQueue("first000001");
    expect(queue.sessionPlayQueueContext()).toBe(null);
  });
});
