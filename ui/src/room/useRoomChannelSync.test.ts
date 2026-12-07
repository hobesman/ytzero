import { describe, expect, test } from "bun:test";
import { syncStillRunning } from "./useRoomChannelSync";

describe("waiting for a channel's sync", () => {
  test("keeps waiting while the job it started runs", () => {
    expect(syncStillRunning({ id: "a", status: "running" }, "a")).toBe(true);
  });

  test("stops once that job has finished or halted", () => {
    expect(syncStillRunning({ id: "a", status: "completed" }, "a")).toBe(false);
    expect(syncStillRunning({ id: "a", status: "halted" }, "a")).toBe(false);
  });

  test("stops when another job has replaced it, or none is left", () => {
    expect(syncStillRunning({ id: "b", status: "running" }, "a")).toBe(false);
    expect(syncStillRunning(null, "a")).toBe(false);
  });
});
