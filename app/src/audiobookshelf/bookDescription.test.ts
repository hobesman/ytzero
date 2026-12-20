import { describe, expect, test } from "bun:test";
import { descriptionText } from "./bookDescription";

describe("a book's description", () => {
  test("HTML becomes paragraphs of plain text", () => {
    expect(descriptionText("<p>Set on the desert planet <b>Arrakis</b>,</p><p>Dune is the story&nbsp;of Paul&#8217;s rise.<br>A classic.</p>"))
      .toBe("Set on the desert planet Arrakis,\n\nDune is the story of Paul’s rise.\nA classic.");
  });

  test("plain text is kept as it is, without extra space", () => {
    expect(descriptionText("  One line.\n\n\n\nAnother  line.  ")).toBe("One line.\n\nAnother line.");
  });

  test("nothing, or only markup, is no description", () => {
    expect(descriptionText(null)).toBeNull();
    expect(descriptionText("<p> </p>")).toBeNull();
  });

  test("a list keeps its items", () => {
    expect(descriptionText("<ul><li>First</li><li>Second</li></ul>")).toBe("• First\n\n• Second");
  });

  test("a very long one is cut", () => {
    const text = descriptionText("a".repeat(6000))!;
    expect(text.length).toBe(5001);
    expect(text.endsWith("…")).toBe(true);
  });
});
