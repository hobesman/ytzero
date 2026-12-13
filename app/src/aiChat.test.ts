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
    expect(result.saved).toEqual({ baseUrl: result.fakeUrl, model: "qwen-test", configured: true, preferLoaded: true, modes: [] });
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

  test("sends photos as image parts, only to a vision model that is already loaded", () => {
    const photo = "data:image/jpeg;base64,/9j/AAAA";
    expect(result.visionLoaded.error).toBeUndefined();
    expect(result.visionLoaded.sent.model).toBe("qwen-vision");
    expect(result.visionLoaded.sent.messages).toEqual([{ role: "user", content: [{ type: "text", text: "Check my work" }, { type: "image_url", image_url: { url: photo } }] }]);
    expect(result.noVisionLoaded).toEqual({ sent: null, error: "aichat_no_vision_model" });
    expect(result.photoOnly).toBe(200);
    expect(result.badPhoto).toEqual({ status: 400, code: "aichat_invalid_messages" });
    expect(result.tooManyPhotos).toEqual({ status: 400, code: "aichat_invalid_messages" });
    expect(result.assistantPhoto).toEqual({ status: 400, code: "aichat_invalid_messages" });
  });

  test("adds a mode's instructions as the system message", () => {
    expect(result.invalidModes).toEqual({ status: 400, code: "aichat_invalid_mode" });
    expect(result.savedModes.map((mode: any) => mode.name)).toEqual(["Math tutor", "Editor"]);
    expect(result.savedModes[0].id).toMatch(/^mode-/);
    expect(result.modeUpstream).toEqual([{ role: "system", content: "Give hints, not answers." }, { role: "user", content: "Say hello" }]);
    expect(result.unknownMode).toEqual({ status: 409, code: "aichat_invalid_mode" });
  });

  test("lets a child profile use only the modes opened to child profiles, without their instructions", () => {
    expect(result.childConfig.access).toBe("ok");
    expect(result.childConfig.childModesOnly).toBe(true);
    expect(result.childConfig.modes).toEqual([{ id: result.savedModes[0].id, name: "Math tutor" }]);
    expect(result.childNoMode).toEqual({ status: 403, code: "aichat_child_blocked" });
    expect(result.childGrownUpMode).toEqual({ status: 403, code: "aichat_child_blocked" });
    expect(result.childTutorStatus).toBe(200);
    expect(result.adminConfigModes[1].instructions).toBe("Edit text.");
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

  test("saves each conversation once, with its mode, photos and the answering model", () => {
    const saved = result.savedChats;
    expect(saved.savedBefore).toBe(true);
    expect(saved.conversationA).toMatch(/^chat-[0-9a-f-]{36}$/);
    expect(saved.continuedId).toBe(saved.conversationA);
    expect(saved.savedA.conversation).toMatchObject({ id: saved.conversationA, userId: 1, modeName: "Math tutor", messageCount: 4, hasPhotos: true, preview: "Say hello" });
    expect(saved.savedA.messages.map((message: any) => [message.role, message.content, message.images.length, message.model])).toEqual([
      ["user", "Say hello", 0, null],
      ["assistant", "Hello", 0, "qwen-test"],
      ["user", "Check this", 1, null],
      ["assistant", "Hello", 0, "qwen-vision"],
    ]);
  });

  test("never lets another profile continue or read a saved conversation", () => {
    const saved = result.savedChats;
    expect(saved.childTakeover).toMatch(/^chat-/);
    expect(saved.childTakeover).not.toBe(saved.conversationA);
    expect(saved.savedAAfterTakeover).toBe(4);
    expect(saved.childReview).toEqual({ list: 403, one: 403, remove: 403 });
    expect(saved.childList.conversations.length).toBeGreaterThan(0);
    expect(saved.childList.conversations.every((chat: any) => chat.userId === result.childId)).toBe(true);
    expect(saved.allProfiles.map((profile: any) => profile.id).sort()).toEqual([1, result.childId].sort());
  });

  test("saves nothing for a request that never reached the model", () => {
    expect(result.savedChats.failedId).toBeNull();
  });

  test("can save only child profiles' chats", () => {
    expect(result.savedChats.childOnly).toEqual({ adminSaved: false, childSaved: true, adminConversation: null, childConversation: true });
  });

  test("deletes a saved conversation for good", () => {
    expect(result.savedChats.deleted).toEqual({ first: 200, read: 404, again: 404 });
  });

  test("reports an unreachable server inside the event stream with its address", () => {
    expect(result.unreachableText).toContain("event: error");
    expect(result.unreachableText).toContain('"code":"aichat_unreachable"');
    expect(result.unreachableText).toContain(`"baseUrl":"${result.fakeUrl}"`);
  });
});
