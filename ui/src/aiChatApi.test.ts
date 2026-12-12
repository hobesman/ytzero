import { describe, expect, test } from "bun:test";
import { parseServerSentEvents } from "./aiChatApi";

describe("AI chat event stream parsing", () => {
  test("returns complete events and keeps a partial one for the next chunk", () => {
    const first = parseServerSentEvents('event: delta\ndata: {"text":"Hel"}\n\nevent: delta\ndata: {"te');
    expect(first.events).toEqual([{ event: "delta", data: '{"text":"Hel"}' }]);
    const second = parseServerSentEvents(`${first.rest}xt":"lo"}\n\nevent: done\ndata: {}\n\n`);
    expect(second.events).toEqual([{ event: "delta", data: '{"text":"lo"}' }, { event: "done", data: "{}" }]);
    expect(second.rest).toBe("");
  });

  test("accepts CRLF line endings and joins multi-line data", () => {
    const parsed = parseServerSentEvents("event: error\r\ndata: line one\r\ndata: line two\r\n\r\n");
    expect(parsed.events).toEqual([{ event: "error", data: "line one\nline two" }]);
  });
});
