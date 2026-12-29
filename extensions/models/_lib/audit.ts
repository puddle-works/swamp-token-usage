/**
 * Comparing each collective's listing with the expected tokens, and the audit
 * that is stored.
 *
 * A token is open while swamp lists it as active. Closed tokens (expired,
 * revoked) get no flag of their own: they show only through `missing`, when
 * their name is still expected. A collective that could not be listed has no
 * tokens and no flags, and its expected tokens are not called missing, since
 * nothing is known about it.
 *
 * @module
 */
import { auditLines } from "./answers.ts";
import { byText, type Kind, KINDS } from "./kinds.ts";
import type { Listing, Token, Unread } from "./listing.ts";

export { type Kind, KINDS };

/** One expected token, as written in the `expectedTokens` setting. */
export interface Expected {
  /** Its collective, with or without @; @puddleworks when left out. */
  collective?: string;
  /** Its name, matched exactly. */
  name: string;
  /** Its scopes, compared as written. */
  scopes: string[];
  /** Where it is used. Not checked. */
  note?: string;
}

/** The day limits from the settings. */
export interface Limits {
  /** Not used for more than this many days, or never, is unused. */
  unusedDays: number;
  /** Expiring within this many days is expiring. */
  expiringDays: number;
}

/** One flag on one token, or on one expected name for `missing`. */
export interface Flag {
  /** What is wrong. */
  kind: Kind;
  /** The token's name, or the expected name for `missing`. */
  token: string;
  /** The flagged token's fingerprint; null for `missing`. */
  fingerprint: string | null;
  /** The detail shown with it, such as `last used 2026-10-02`; "" when none. */
  detail: string;
}

/** One collective in a stored audit. */
export interface CollectiveAudit {
  /** The collective, with its @. */
  collective: string;
  /** listed, or why it could not be. */
  status: "listed" | Unread;
  /** Why it could not be listed. */
  reason?: string;
  /** How many tokens are open and closed; only for a listed collective. */
  counts?: { active: number; closed: number };
  /** Its tokens; none for a collective that could not be listed. */
  tokens: Token[];
  /** Its flags; none for a collective that could not be listed. */
  flags: Flag[];
}

/** A count per flag kind, and in all. */
export type Counts = Record<Kind, number> & { total: number };

/** One stored audit, before its answer lines. */
export interface AuditCore {
  /** When it was run (ISO). */
  auditedAt: string;
  /** The settings it ran with. */
  settings: Limits & { expectedCount: number };
  /** Each collective, in the order asked for. */
  collectives: CollectiveAudit[];
  /** The collectives that could not be listed, each with its reason. */
  unread: Array<{ collective: string; status: Unread; reason: string }>;
  /** Over the listed collectives; null when none was listed. */
  verdict: "all as expected" | "flags found" | null;
  /** How many flags of each kind. */
  counts: Counts;
}

/** One stored audit with its answer, one line an item. */
export interface Audit extends AuditCore {
  /** The audit's answer. */
  items: Array<{ text: string }>;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** A collective with its @, lower case; @puddleworks when none is given. */
export function normaliseCollective(collective?: string): string {
  const c = (collective ?? "@puddleworks").trim().toLowerCase();
  return c.startsWith("@") ? c : `@${c}`;
}

const sameSet = (a: string[], b: string[]) =>
  a.length === b.length && a.every((x) => b.includes(x));

/** The scopes listed but not expected, and expected but not listed. */
function scopeDetail(listed: string[], expected: string[]): string {
  const extra = [...new Set(listed.filter((s) => !expected.includes(s)))]
    .sort(byText);
  const absent = [...new Set(expected.filter((s) => !listed.includes(s)))]
    .sort(byText);
  return [
    extra.length ? `extra: ${extra.join(", ")}` : "",
    absent.length ? `absent: ${absent.join(", ")}` : "",
  ].filter((p) => p !== "").join("; ");
}

/**
 * The flags of one collective's tokens against the tokens expected in it:
 * each open token's in listing order (unexpected or scope mismatch, then
 * unused, then expiring), then each missing expected name in the list's order.
 */
export function flagsFor(
  tokens: Token[],
  expected: Expected[],
  now: Date,
  limits: Limits,
): Flag[] {
  const flags: Flag[] = [];
  const wanted = new Map(expected.map((e) => [e.name, e]));
  const open = tokens.filter((t) => !t.closed);
  const unusedBefore = now.getTime() - limits.unusedDays * DAY_MS;
  const expiringBy = now.getTime() + limits.expiringDays * DAY_MS;
  for (const t of open) {
    const flag = (kind: Kind, detail: string) =>
      flags.push({ kind, token: t.name, fingerprint: t.fingerprint, detail });
    const e = wanted.get(t.name);
    if (!e) flag("unexpected", "");
    else if (!sameSet(t.scopes, [...new Set(e.scopes)])) {
      flag("scopeMismatch", scopeDetail(t.scopes, e.scopes));
    }
    if (t.lastUsed === null) flag("unused", "never used");
    else if (Date.parse(t.lastUsed) < unusedBefore) {
      flag("unused", `last used ${t.lastUsed.slice(0, 10)}`);
    }
    if (t.expires !== null) {
      const at = Date.parse(t.expires);
      if (at >= now.getTime() && at <= expiringBy) {
        flag("expiring", `expires ${t.expires.slice(0, 10)}`);
      }
    }
  }
  for (const e of expected) {
    if (open.some((t) => t.name === e.name)) continue;
    const latest = tokens.filter((t) => t.name === e.name)
      .sort((a, b) => byText(b.created, a.created))[0];
    flags.push({
      kind: "missing",
      token: e.name,
      fingerprint: null,
      detail: latest ? latest.status : "not found",
    });
  }
  return flags;
}

/** The stored audit of every collective asked for. */
export function buildAudit(
  listings: Array<{ collective: string; listing: Listing }>,
  expected: Expected[],
  now: Date,
  limits: Limits,
): Audit {
  const collectives = listings.map(
    ({ collective, listing }): CollectiveAudit => {
      if (listing.status !== "listed") {
        return {
          collective,
          status: listing.status,
          reason: listing.reason,
          tokens: [],
          flags: [],
        };
      }
      const mine = expected.filter((e) =>
        normaliseCollective(e.collective) === collective
      );
      const closed = listing.tokens.filter((t) => t.closed).length;
      return {
        collective,
        status: "listed",
        counts: { active: listing.tokens.length - closed, closed },
        tokens: listing.tokens,
        flags: flagsFor(listing.tokens, mine, now, limits),
      };
    },
  );
  const counts = Object.fromEntries(
    KINDS.map((k) => [
      k,
      collectives.reduce(
        (n, c) => n + c.flags.filter((f) => f.kind === k).length,
        0,
      ),
    ]),
  ) as Counts;
  counts.total = KINDS.reduce((n, k) => n + counts[k], 0);
  const listed = collectives.some((c) => c.status === "listed");
  const core: AuditCore = {
    auditedAt: now.toISOString(),
    settings: { ...limits, expectedCount: expected.length },
    collectives,
    unread: collectives.filter((c) => c.status !== "listed").map((c) => ({
      collective: c.collective,
      status: c.status as Unread,
      reason: c.reason ?? "",
    })),
    verdict: !listed
      ? null
      : counts.total > 0
      ? "flags found"
      : "all as expected",
    counts,
  };
  return { ...core, items: auditLines(core).map((text) => ({ text })) };
}
