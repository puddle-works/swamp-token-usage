/**
 * The kinds of flag, in the order one token's flags are listed.
 *
 * @module
 */

/** The kinds of flag, in the order one token's flags are listed. */
export const KINDS = [
  "unexpected",
  "missing",
  "scopeMismatch",
  "unused",
  "expiring",
] as const;
/** One kind of flag. */
export type Kind = typeof KINDS[number];

/** Compare two texts by code point, the same on every computer. */
export const byText = (a: string, b: string): number =>
  a < b ? -1 : a > b ? 1 : 0;
