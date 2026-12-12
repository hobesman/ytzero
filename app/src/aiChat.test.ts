import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";

const root = mkdtempSync(resolve(tmpdir(), "ytzero-aichat-test-"));
let result: Record<string, any> = {};

beforeAll(async () => {
  const child = Bun.spawn(["bun", "app/tests/aiChatHarness.ts"], {
    cwd: resolve(import.meta.dir, "../.."),
    env: { ...Bun.env, DB_PATH: resolve(root, "db", "source.db") },
    stdout: "pipe", stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
  if (exitCode !== 0) throw new Error(`AI chat harness failed:\n${stderr}\n${stdout}`);
  const line = stdout.split("\n").find((entry) => entry.startsWith("RESULT "));
  if (!line) throw new Error(`AI chat harness returned no result:\n${stdout}`);
  result = JSON.parse(line.slice(7));
});

afterAll(() => rmSync(root, { recursive: true, force: true }));

describe("AI chat plugin", () => {
  test("is off on a fresh install and refuses to chat until enabled and configured", () => {
    expect(result.enabledByDefault).toBe(false);
    expect(result.disabledChat).toEqual({ status: 404, code: "aichat_disabled" });
    expect(result.unconfiguredChat).toEqual({ status: 409, code: "aichat_not_configured" });
  });

  test("lists chat models without embedding models and stores the address without /v1", () => {
    expect(result.models).toEqual({ models: ["qwen-test"] });
    expect(result.saved).toEqual({ baseUrl: result.fakeUrl, model: "qwen-test", configured: true, preferLoaded: true });
    expect(result.childConfigChange).toBe(403);
  });

  test("streams the reply as delta events, skipping reasoning text", () => {
    expect(result.streamedStatus).toBe(200);
    expect(result.streamedType).toContain("text/event-stream");
    expect(result.streamedText).toContain('event: delta\ndata: {"text":"Hel"}');
    expect(result.streamedText).toContain('event: delta\ndata: {"text":"lo"}');
    expect(result.streamedText).toContain("event: done");
    expect(result.streamedText).not.toContain("thinking hidden");
    expect(result.upstreamBody).toEqual({
      model: "qwen-test",
      stream: true,
      messages: [{ role: "assistant", content: "Earlier answer" }, { role: "user", content: "Say hello" }],
    });
  });

  test("uses a model LM Studio already has loaded, and the chosen one only when none is", () => {
    const chosen = { sent: "qwen-test", announced: "qwen-test" };
    expect(result.loadedChoice.noneLoaded).toEqual(chosen);
    expect(result.loadedChoice.otherLoaded).toEqual({ sent: "qwen-vision", announced: "qwen-vision" });
    expect(result.loadedChoice.bothLoaded).toEqual(chosen);
    expect(result.loadedChoice.onlyEmbeddingLoaded).toEqual(chosen);
    expect(result.loadedChoice.noLoadStateApi).toEqual(chosen);
    expect(result.preferLoadedOff).toEqual(chosen);
  });

  test("rejects system messages, oversized conversations and non-http addresses", () => {
    expect(result.invalidChat).toEqual({ status: 400, code: "aichat_invalid_messages" });
    expect(result.tooLongCode).toBe("aichat_invalid_messages");
    expect(result.invalidUrlCode).toBe("aichat_invalid_config");
  });

  test("blocks child profiles unless the administrator allows them", () => {
    expect(result.childBlocked).toEqual({ status: 403, code: "aichat_child_blocked" });
    expect(result.childAllowed).toBe(200);
  });

  test("reports an unreachable server inside the event stream with its address", () => {
    expect(result.unreachableText).toContain("event: error");
    expect(result.unreachableText).toContain('"code":"aichat_unreachable"');
    expect(result.unreachableText).toContain(`"baseUrl":"${result.fakeUrl}"`);
  });
});
