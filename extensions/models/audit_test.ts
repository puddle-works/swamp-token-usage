/**
 * Tests for comparing a listing with the expected tokens: each flag, its
 * boundaries, closed tokens, shared names, unread collectives and the verdict.
 *
 * @module
 */
import { assertEquals } from "jsr:@std/assert@1.0.19";
import { buildAudit, type Expected, flagsFor } from "./_lib/audit.ts";
import type { Listing, Token } from "./_lib/listing.ts";

const NOW = new Date("2026-12-29T12:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;
const LIMITS = { unusedDays: 30, expiringDays: 14 };
const ago = (days: number) =>
  new Date(NOW.getTime() - days * DAY).toISOString();
const ahead = (days: number) =>
  new Date(NOW.getTime() + days * DAY).toISOString();

/** A made-up open token, used yesterday, never expiring. */
function token(name: string, over: Partial<Token> = {}): Token {
  return {
    name,
    status: "active",
    enabled: true,
    scopes: ["extensions:read"],
    created: "2026-01-01T00:00:00.000Z",
    expires: null,
    lastUsed: ago(1),
    fingerprint: `fp-${name}`,
    mintedBy: null,
    closed: false,
    ...over,
  };
}
const closed = (name: string, status: "expired" | "revoked") =>
  token(name, { status, closed: true });
const want = (name: string, scopes = ["extensions:read"]): Expected => ({
  name,
  scopes,
});
const kinds = (flags: { kind: string; token: string }[]) =>
  flags.map((f) => `${f.token}:${f.kind}`);

Deno.test("AC2: an open token not expected is unexpected", () => {
  const flags = flagsFor([token("example-a")], [], NOW, LIMITS);
  assertEquals(kinds(flags), ["example-a:unexpected"]);
  assertEquals(flags[0].fingerprint, "fp-example-a");
});

Deno.test("AC2: an expected token absent, only expired or only revoked is missing", () => {
  const flags = flagsFor(
    [closed("example-exp", "expired"), closed("example-rev", "revoked")],
    [want("example-gone"), want("example-exp"), want("example-rev")],
    NOW,
    LIMITS,
  );
  assertEquals(
    flags.map((f) => [f.token, f.kind, f.detail, f.fingerprint]),
    [
      ["example-gone", "missing", "not found", null],
      ["example-exp", "missing", "expired", null],
      ["example-rev", "missing", "revoked", null],
    ],
  );
});

Deno.test("AC2: one revoked and one open token of an expected name is not missing", () => {
  const flags = flagsFor(
    [closed("example-a", "revoked"), token("example-a")],
    [want("example-a")],
    NOW,
    LIMITS,
  );
  assertEquals(flags, []);
});

Deno.test("AC3: scope mismatch names the extra and the absent scopes", () => {
  const extra = flagsFor(
    [token("example-a", { scopes: ["extensions:read", "tokens:mint"] })],
    [want("example-a")],
    NOW,
    LIMITS,
  );
  assertEquals(
    extra.map((f) => [f.kind, f.detail]),
    [["scopeMismatch", "extra: tokens:mint"]],
  );
  const wider = flagsFor(
    [token("example-a", { scopes: ["extensions:*"] })],
    [want("example-a")],
    NOW,
    LIMITS,
  );
  assertEquals(
    wider.map((f) => f.detail),
    ["extra: extensions:*; absent: extensions:read"],
  );
  const sameSet = flagsFor(
    [token("example-a", { scopes: ["b:x", "a:y"] })],
    [want("example-a", ["a:y", "b:x"])],
    NOW,
    LIMITS,
  );
  assertEquals(sameSet, []);
});

Deno.test("AC4: unused at more than 30 days or never used; the limit is a setting", () => {
  const listing = [
    token("example-never", { lastUsed: null }),
    token("example-31", { lastUsed: ago(31) }),
    token("example-30", { lastUsed: ago(30) }),
    token("example-29", { lastUsed: ago(29) }),
    token("example-61", { lastUsed: ago(61) }),
  ];
  const expected = listing.map((t) => want(t.name));
  const at30 = flagsFor(listing, expected, NOW, LIMITS);
  assertEquals(
    at30.map((f) => [f.token, f.detail]),
    [
      ["example-never", "never used"],
      ["example-31", `last used ${ago(31).slice(0, 10)}`],
      ["example-61", `last used ${ago(61).slice(0, 10)}`],
    ],
  );
  const at60 = flagsFor(listing, expected, NOW, { ...LIMITS, unusedDays: 60 });
  assertEquals(kinds(at60), ["example-never:unused", "example-61:unused"]);
});

Deno.test("AC5: expiring within 14 days with its date; the limit is a setting", () => {
  const listing = [
    token("example-13", { expires: ahead(13) }),
    token("example-14", { expires: ahead(14) }),
    token("example-15", { expires: ahead(15) }),
    token("example-now", { expires: NOW.toISOString() }),
    token("example-past", { expires: ago(2) }),
    token("example-none", { expires: null }),
  ];
  const expected = listing.map((t) => want(t.name));
  const at14 = flagsFor(listing, expected, NOW, LIMITS);
  assertEquals(
    at14.map((f) => [f.token, f.kind, f.detail]),
    [
      ["example-13", "expiring", `expires ${ahead(13).slice(0, 10)}`],
      ["example-14", "expiring", `expires ${ahead(14).slice(0, 10)}`],
      ["example-now", "expiring", `expires ${NOW.toISOString().slice(0, 10)}`],
    ],
  );
  const at20 = flagsFor(listing, expected, NOW, {
    ...LIMITS,
    expiringDays: 20,
  });
  assertEquals(kinds(at20), [
    "example-13:expiring",
    "example-14:expiring",
    "example-15:expiring",
    "example-now:expiring",
  ]);
});

Deno.test("AC6: expired and revoked tokens not expected are closed and not flagged", () => {
  const flags = flagsFor(
    [
      closed("example-x", "expired"),
      closed("example-y", "revoked"),
      // Closed tokens are never unused or expiring either.
      token("example-z", {
        status: "expired",
        closed: true,
        lastUsed: null,
        expires: ago(1),
      }),
    ],
    [],
    NOW,
    LIMITS,
  );
  assertEquals(flags, []);
});

Deno.test("P4: two open tokens share an expected name, one with the wrong scopes", () => {
  const flags = flagsFor(
    [
      token("example-a", { fingerprint: "fp-one" }),
      token("example-a", { fingerprint: "fp-two", scopes: ["tokens:mint"] }),
    ],
    [want("example-a")],
    NOW,
    LIMITS,
  );
  assertEquals(
    flags.map((f) => [f.kind, f.fingerprint, f.detail]),
    [[
      "scopeMismatch",
      "fp-two",
      "extra: tokens:mint; absent: extensions:read",
    ]],
  );
});

Deno.test("a token can carry several flags", () => {
  const flags = flagsFor(
    [token("example-a", { lastUsed: null, expires: ahead(3) })],
    [],
    NOW,
    LIMITS,
  );
  assertEquals(kinds(flags), [
    "example-a:unexpected",
    "example-a:unused",
    "example-a:expiring",
  ]);
});

const listed = (tokens: Token[]): Listing => ({ status: "listed", tokens });
const unread: Listing = { status: "no-access", reason: "can't" };

Deno.test("buildAudit: counts, verdict and expected entries per collective", () => {
  const audit = buildAudit(
    [
      {
        collective: "@puddleworks",
        listing: listed([
          token("example-a"),
          token("example-b", { lastUsed: null }),
          closed("example-c", "revoked"),
        ]),
      },
      {
        collective: "@example-two",
        listing: listed([token("example-a")]),
      },
    ],
    [
      want("example-a"),
      {
        collective: "puddleworks",
        name: "example-b",
        scopes: ["extensions:read"],
      },
      {
        collective: "@example-two",
        name: "example-a",
        scopes: ["extensions:read"],
      },
    ],
    NOW,
    LIMITS,
  );
  assertEquals(audit.auditedAt, NOW.toISOString());
  assertEquals(audit.verdict, "flags found");
  assertEquals(audit.counts, {
    unexpected: 0,
    missing: 0,
    scopeMismatch: 0,
    unused: 1,
    expiring: 0,
    total: 1,
  });
  assertEquals(audit.collectives[0].counts, { active: 2, closed: 1 });
  assertEquals(audit.collectives[1].flags, []);
  assertEquals(audit.unread, []);
  assertEquals(audit.settings, {
    unusedDays: 30,
    expiringDays: 14,
    expectedCount: 3,
  });
});

Deno.test("buildAudit: all as expected when nothing is flagged", () => {
  const audit = buildAudit(
    [{ collective: "@puddleworks", listing: listed([token("example-a")]) }],
    [want("example-a")],
    NOW,
    LIMITS,
  );
  assertEquals(audit.verdict, "all as expected");
  assertEquals(audit.counts.total, 0);
});

Deno.test("AC7: an unread collective stores nothing and isn't flagged missing", () => {
  const audit = buildAudit(
    [
      { collective: "@example-two", listing: unread },
      { collective: "@puddleworks", listing: listed([token("example-a")]) },
    ],
    [
      want("example-a"),
      { collective: "@example-two", name: "example-b", scopes: [] },
    ],
    NOW,
    LIMITS,
  );
  assertEquals(audit.collectives[0], {
    collective: "@example-two",
    status: "no-access",
    reason: "can't",
    tokens: [],
    flags: [],
  });
  assertEquals(audit.unread, [
    { collective: "@example-two", status: "no-access", reason: "can't" },
  ]);
  assertEquals(audit.verdict, "all as expected");
});

Deno.test("AC7: with no collective listed the verdict is null", () => {
  const audit = buildAudit(
    [{ collective: "@puddleworks", listing: unread }],
    [want("example-a")],
    NOW,
    LIMITS,
  );
  assertEquals(audit.verdict, null);
  assertEquals(audit.counts.total, 0);
});

Deno.test("with no expected list every open token is unexpected", () => {
  const audit = buildAudit(
    [
      {
        collective: "@puddleworks",
        listing: listed([token("example-a"), closed("example-b", "expired")]),
      },
    ],
    [],
    NOW,
    LIMITS,
  );
  assertEquals(kinds(audit.collectives[0].flags), ["example-a:unexpected"]);
});
