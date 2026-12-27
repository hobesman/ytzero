import type { SearchCorrection } from "../../shared/searchCorrection";

// YouTube and YouTube Music correct what they take for typos: a search for
// "finnce" answers with results for "finance", and says so in the response.

/** Field 8 { 1: 1 } of the search params: YouTube's own "Search instead for" link sets it. */
const EXACT_SPELLING = Buffer.from([0x42, 0x02, 0x08, 0x01]);

/** Search params (a filter, or none) with spelling correction turned off. */
export function exactSpellingParams(params = ""): string {
  return Buffer.concat([Buffer.from(params, "base64"), EXACT_SPELLING]).toString("base64");
}

/** The results page's `&sp=` filter with spelling correction turned off. */
export function exactSpellingFilter(filter = ""): string {
  return `&sp=${encodeURIComponent(exactSpellingParams(decodeURIComponent(filter.replace(/^&sp=/, ""))))}`;
}

function find(node: any, key: string): any {
  if (!node || typeof node !== "object") return undefined;
  if (!Array.isArray(node) && node[key]) return node[key];
  for (const value of Object.values(node)) {
    const found = find(value, key);
    if (found) return found;
  }
  return undefined;
}

/** What YouTube searched for in place of `asked`, or null when it searched as asked.
 * "Did you mean" suggestions don't count: those results are for what was asked. */
export function searchCorrection(data: unknown, asked: string): SearchCorrection | null {
  const corrected = find(data, "showingResultsForRenderer")?.correctedQuery;
  const shown = String(corrected?.simpleText ?? corrected?.runs?.map((run: any) => run?.text ?? "").join("") ?? "").trim();
  return shown ? { asked, shown } : null;
}
