import { describe, expect, test } from "bun:test";
import { createYouTubeMusicClient } from "./music/youtubeMusicClient";
import { exactSpellingFilter, exactSpellingParams, searchCorrection } from "./youtubeSpelling";

const showing = (text: string[]) => ({ contents: [{ showingResultsForRenderer: { correctedQuery: { runs: text.map((part) => ({ text: part })) } } }] });

describe("YouTube's spelling correction", () => {
  test("reads what YouTube searched for instead", () => {
    expect(searchCorrection(showing(["linus ", "tech", " tips"]), "linus tehc tips")).toEqual({ asked: "linus tehc tips", shown: "linus tech tips" });
  });

  test("a suggestion, or no correction, is not one", () => {
    expect(searchCorrection({ didYouMeanRenderer: { correctedQuery: { runs: [{ text: "finance" }] } } }, "finnce")).toBe(null);
    expect(searchCorrection({ contents: [] }, "finance")).toBe(null);
    expect(searchCorrection(null, "finance")).toBe(null);
  });

  test("asks for the typed spelling the way YouTube's own link does", () => {
    expect(exactSpellingParams()).toBe("QgIIAQ==");
    expect(exactSpellingFilter()).toBe("&sp=QgIIAQ%3D%3D");
    expect(exactSpellingFilter("&sp=EgIQAg%3D%3D")).toBe("&sp=EgIQAkICCAE%3D");
    expect(exactSpellingFilter("&sp=EgIQAw%3D%3D")).toBe("&sp=EgIQA0ICCAE%3D");
  });

  test("a music search reports the correction, and every exact search turns it off", async () => {
    const sent: { query: string; params?: string }[] = [];
    const client = createYouTubeMusicClient({
      fetch: async (url, init) => {
        if (!url.includes("/search")) return new Response("");
        sent.push(JSON.parse(String(init?.body)));
        return Response.json(showing(["Finance"]));
      },
    });
    expect((await client.searchSongsPage(1, "Finnce")).correction).toEqual({ asked: "Finnce", shown: "Finance" });
    await client.searchAll(1, "Finnce");
    expect(sent[1]?.params).toBe(undefined);
    const usual = sent.splice(0);
    await client.searchSongsPage(1, "Finnce", true);
    await client.searchAll(1, "Finnce", true);
    await client.searchPlaylists(1, "Finnce", true);
    await client.searchCommunityPlaylists(1, "Finnce", true);
    expect(sent.map((body) => body.query)).toEqual(["Finnce", "Finnce", "Finnce", "Finnce"]);
    expect(sent[0]?.params).toBe(exactSpellingParams(usual[0]?.params));
    for (const body of sent) expect(Buffer.from(body.params ?? "", "base64").subarray(-4).toString("hex")).toBe("42020801");
  });
});
