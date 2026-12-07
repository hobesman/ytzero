import { describe, expect, test } from "bun:test";
import type { PlaybackQueueContext } from "./playbackQueue";
import type { Video } from "./types";
import {
  applyUpcomingChanges, canRevealMoreUpcoming, nextUpcomingLimit, sessionIdsAhead,
  UPCOMING_LIMIT, UPCOMING_PAGE, upcomingFromSession, upcomingList,
} from "./upcomingQueue";

const video = (id: string, fields: Partial<Video> = {}) => ({ video_id: id, title: id, status: "inbox", ...fields }) as Video;
const session = (ids: string[]): PlaybackQueueContext => ({ version: 1, kind: "session", ids });

describe("up next paging", () => {
  test("asks for one page more each tap, and never past the server's ceiling", () => {
    expect(nextUpcomingLimit(0)).toBe(UPCOMING_PAGE);
    expect(nextUpcomingLimit(UPCOMING_PAGE)).toBe(UPCOMING_PAGE * 2);
    expect(nextUpcomingLimit(UPCOMING_LIMIT)).toBe(UPCOMING_LIMIT);
    expect(nextUpcomingLimit(UPCOMING_LIMIT - 1)).toBe(UPCOMING_LIMIT);
  });

  test("reads the run ahead straight out of the session queue the device holds", () => {
    const ids = sessionIdsAhead(session(["a", "b", "c", "d"]), "b");
    expect(ids).toEqual(["c", "d"]);
    expect(sessionIdsAhead(session(["a", "b"]), "missing")).toEqual([]);
    expect(sessionIdsAhead({ version: 1, kind: "history" }, "a")).toEqual([]);
    const known = [video("c"), video("d")];
    expect(upcomingFromSession(ids, known, 1).map((item) => item.video_id)).toEqual(["c"]);
    expect(upcomingFromSession(ids, known, 9).map((item) => item.video_id)).toEqual(["c", "d"]);
    expect(upcomingFromSession(ids, known, 0)).toEqual([]);
    // An id the device has no details for is skipped rather than drawn blank.
    expect(upcomingFromSession(ids, [video("d")], 9).map((item) => item.video_id)).toEqual(["d"]);
  });

  test("offers Show more until a request comes back short", () => {
    expect(canRevealMoreUpcoming({ requested: 0, received: 0, hasNext: true })).toBe(true);
    expect(canRevealMoreUpcoming({ requested: 0, received: 0, hasNext: false })).toBe(false);
    expect(canRevealMoreUpcoming({ requested: 4, received: 4, hasNext: true })).toBe(true);
    expect(canRevealMoreUpcoming({ requested: 4, received: 3, hasNext: true })).toBe(false);
    expect(canRevealMoreUpcoming({ requested: UPCOMING_LIMIT, received: UPCOMING_LIMIT, hasNext: true })).toBe(false);
  });

  test("lists the resolved next video until the loaded run replaces it", () => {
    expect(upcomingList(video("a"), []).map((item) => item.video_id)).toEqual(["a"]);
    expect(upcomingList(video("a"), [video("a"), video("b")]).map((item) => item.video_id)).toEqual(["a", "b"]);
    expect(upcomingList(null, [])).toEqual([]);
  });

  test("keeps a long-pressed video's own change and drops it once archived", () => {
    const list = [video("a"), video("b")];
    expect(applyUpcomingChanges(list, { a: video("a", { liked: 1 }) })[0]!.liked).toBe(1);
    expect(applyUpcomingChanges(list, { a: video("a", { status: "archived" }) }).map((item) => item.video_id)).toEqual(["b"]);
    expect(applyUpcomingChanges(list, {})).toEqual(list);
  });
});
