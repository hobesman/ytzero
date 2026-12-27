/**
 * YouTube answered a search with results for a different spelling: `asked` is
 * what was typed, `shown` what the results are for. Searching again with
 * `exact=1` gets the results for what was typed.
 */
export type SearchCorrection = { asked: string; shown: string };
