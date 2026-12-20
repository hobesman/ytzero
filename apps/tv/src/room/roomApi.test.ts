import { describe, expect, test } from "bun:test";
import { RoomApi, roomArtUri, skillName } from "./roomApi";

const instance = "https://tube.example";

describe("room art", () => {
  test("YouTube's pictures go through the instance's image proxy, signed in", () => {
    expect(roomArtUri(instance, "https://i.ytimg.com/vi/abc/hqdefault.jpg"))
      .toEqual({ uri: `${instance}/api/img?u=${encodeURIComponent("https://i.ytimg.com/vi/abc/hqdefault.jpg")}`, signed: true });
  });

  test("the server's own pictures are signed in", () => {
    expect(roomArtUri(instance, "/api/alexa/books/items/b1/cover")).toEqual({ uri: `${instance}/api/alexa/books/items/b1/cover`, signed: true });
  });

  test("another service's art loads from its own address without the sign-in", () => {
    expect(roomArtUri(instance, "https://m.media-amazon.com/images/I/x.jpg")).toEqual({ uri: "https://m.media-amazon.com/images/I/x.jpg", signed: false });
    const source = new RoomApi(instance, "token").artSource("https://m.media-amazon.com/images/I/x.jpg");
    expect(source?.headers).toBeUndefined();
  });

  test("plain http and missing art load nothing", () => {
    expect(roomArtUri(instance, "http://example.com/a.jpg")).toBeNull();
    expect(roomArtUri(instance, null)).toBeNull();
  });
});

test("skill names are written as names", () => {
  expect(skillName("hoban music")).toBe("Hoban Music");
  expect(skillName("")).toBeNull();
});
