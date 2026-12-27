/** What the top-bar search looks for: YouTube videos and channels, or YouTube Music. */
export type SearchMode = "videos" | "music";

/** The mode a page implies: music pages search music, everything else searches videos. */
export function searchModeForPath(pathname: string): SearchMode {
  return pathname === "/music" || pathname.startsWith("/music/") ? "music" : "videos";
}

/** A search's part of the address. `exact` keeps the typed spelling, which YouTube otherwise may correct. */
export function searchParams(query: string, exact = false): string {
  return `?q=${encodeURIComponent(query)}${exact ? "&exact=1" : ""}`;
}

/** Where a search for `query` in `mode` lands. An empty video search goes home, as it always has. */
export function searchPath(mode: SearchMode, query: string, exact = false): string {
  const q = query.trim();
  if (mode === "music") return q ? `/music/search${searchParams(q, exact)}` : "/music/search";
  return q ? `/search${searchParams(q, exact)}` : "/";
}
