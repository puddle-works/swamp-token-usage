/**
 * Tests for the answer lines: the audit's, and the two views answered from a
 * stored audit, with unread collectives first and no all-clear when nothing
 * was read.
 *
 * @module
 */
import { assertEquals } from "jsr:@std/assert@1.0.19";
import { auditLines, stamp, viewLines } from "./_lib/answers.ts";
import { type Audit, buildAudit } from "./_lib/audit.ts";
import type { Listing, Token } from "./_lib/listing.ts";

const NOW = new Date("2026-12-29T12:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;
const LIMITS = { unusedDays: 30, expiringDays: 14 };
const ago = (days: number) =>
  new Date(NOW.getTime() - days * DAY).toISOString();
const ahead = (days: number) =>
  new Date(NOW.getTime() + days * DAY).toISOString();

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
const listed = (tokens: Token[]): Listing => ({ status: "listed", tokens });
const noAccess: Listing = {
  status: "no-access",
  reason: "This sign-in can't list its tokens.",
};
const noSignIn: Listing = {
  status: "no-sign-in",
  reason: "No swamp sign-in on this computer.",
};

/** One listed collective with an unused, an unexpected and an expiring token. */
function mixed(): Audit {
  return buildAudit(
    [{
      collective: "@puddleworks",
      listing: listed([
        token("example-b", { lastUsed: ago(40) }),
        token("example-a", { lastUsed: null }),
        token("example-c", { expires: ahead(5) }),
        token("example-d", { status: "revoked", closed: true }),
      ]),
    }],
    [
      { name: "example-a", scopes: ["extensions:read"] },
      { name: "example-c", scopes: ["extensions:read"] },
      { name: "example-gone", scopes: [] },
    ],
    NOW,
    LIMITS,
  );
}

Deno.test("stamp writes an ISO time as the answers show it", () => {
  assertEquals(stamp("2026-12-29T12:00:00.000Z"), "2026-12-29 12:00 UTC");
});

Deno.test("audit lines: header per collective, flags by token name then kind", () => {
  assertEquals(auditLines(mixed()), [
    "@puddleworks tokens at 2026-12-29 12:00 UTC: 3 active, 1 closed. Flags: 5.",
    "- example-a: unused (never used)",
    "- example-b: unexpected",
    "- example-b: unused (last used 2026-11-19)",
    `- example-c: expiring (expires ${ahead(5).slice(0, 10)})`,
    "- example-gone: missing (not found)",
  ]);
});

Deno.test("audit lines: unread collectives first, then the listed ones", () => {
  const audit = buildAudit(
    [
      { collective: "@puddleworks", listing: listed([token("example-a")]) },
      { collective: "@example-two", listing: noAccess },
    ],
    [{ name: "example-a", scopes: ["extensions:read"] }],
    NOW,
    LIMITS,
  );
  assertEquals(auditLines(audit), [
    "@example-two: This sign-in can't list its tokens.",
    "@puddleworks tokens at 2026-12-29 12:00 UTC: 1 active, 0 closed. Flags: 0.",
  ]);
});

Deno.test("audit lines: nothing listed says so", () => {
  const audit = buildAudit(
    [{ collective: "@puddleworks", listing: noSignIn }],
    [],
    NOW,
    LIMITS,
  );
  assertEquals(auditLines(audit), [
    "@puddleworks: No swamp sign-in on this computer.",
    "No collective could be listed.",
  ]);
});

Deno.test("unused-unexpected view: unused, then unexpected, by name", () => {
  assertEquals(viewLines(mixed(), "unused-unexpected"), [
    "From the audit at 2026-12-29 12:00 UTC:",
    "- example-a: unused (never used)",
    "- example-b: unused (last used 2026-11-19)",
    "- example-b: unexpected",
  ]);
});

Deno.test("unused-unexpected view: the No lines when there are none", () => {
  const audit = buildAudit(
    [{ collective: "@puddleworks", listing: listed([token("example-a")]) }],
    [{ name: "example-a", scopes: ["extensions:read"] }],
    NOW,
    LIMITS,
  );
  assertEquals(viewLines(audit, "unused-unexpected"), [
    "From the audit at 2026-12-29 12:00 UTC:",
    "No unused tokens.",
    "No unexpected tokens.",
  ]);
});

Deno.test("expiring view: by date, then a No line when none", () => {
  const audit = buildAudit(
    [{
      collective: "@puddleworks",
      listing: listed([
        token("example-z", { expires: ahead(2) }),
        token("example-y", { expires: ahead(9) }),
        token("example-x", { expires: ahead(9) }),
      ]),
    }],
    [],
    NOW,
    LIMITS,
  );
  assertEquals(viewLines(audit, "expiring"), [
    "Expiring within 14 days, from the audit at 2026-12-29 12:00 UTC:",
    `- example-z: expires ${ahead(2).slice(0, 10)}`,
    `- example-x: expires ${ahead(9).slice(0, 10)}`,
    `- example-y: expires ${ahead(9).slice(0, 10)}`,
  ]);
  const none = buildAudit(
    [{ collective: "@puddleworks", listing: listed([token("example-a")]) }],
    [],
    NOW,
    { unusedDays: 30, expiringDays: 7 },
  );
  assertEquals(viewLines(none, "expiring"), [
    "Expiring within 7 days, from the audit at 2026-12-29 12:00 UTC:",
    "No tokens expire within 7 days.",
  ]);
});

Deno.test("P1, Q1: an unread collective is named right after each view's header", () => {
  const audit = buildAudit(
    [
      {
        collective: "@puddleworks",
        listing: listed([token("example-a", { lastUsed: null })]),
      },
      { collective: "@example-two", listing: noAccess },
    ],
    [{ name: "example-a", scopes: ["extensions:read"] }],
    NOW,
    LIMITS,
  );
  assertEquals(viewLines(audit, "unused-unexpected"), [
    "From the audit at 2026-12-29 12:00 UTC:",
    "@example-two: This sign-in can't list its tokens.",
    "- @puddleworks/example-a: unused (never used)",
    "No unexpected tokens.",
  ]);
  assertEquals(viewLines(audit, "expiring"), [
    "Expiring within 14 days, from the audit at 2026-12-29 12:00 UTC:",
    "@example-two: This sign-in can't list its tokens.",
    "No tokens expire within 14 days.",
  ]);
});

Deno.test("P1: with nothing listed, neither view gives an all-clear", () => {
  const audit = buildAudit(
    [
      { collective: "@puddleworks", listing: noSignIn },
      { collective: "@example-two", listing: noAccess },
    ],
    [{ name: "example-a", scopes: [] }],
    NOW,
    LIMITS,
  );
  assertEquals(audit.verdict, null);
  assertEquals(viewLines(audit, "unused-unexpected"), [
    "From the audit at 2026-12-29 12:00 UTC:",
    "@puddleworks: No swamp sign-in on this computer.",
    "@example-two: This sign-in can't list its tokens.",
    "No collective could be listed.",
  ]);
  assertEquals(viewLines(audit, "expiring"), [
    "Expiring within 14 days, from the audit at 2026-12-29 12:00 UTC:",
    "@puddleworks: No swamp sign-in on this computer.",
    "@example-two: This sign-in can't list its tokens.",
    "No collective could be listed.",
  ]);
});

Deno.test("P7: @C/NAME in both views when more than one collective was listed", () => {
  const audit = buildAudit(
    [
      {
        collective: "@puddleworks",
        listing: listed([token("example-a", { expires: ahead(1) })]),
      },
      {
        collective: "@example-two",
        listing: listed([token("example-a", { lastUsed: null })]),
      },
    ],
    [
      { name: "example-a", scopes: ["extensions:read"] },
      {
        collective: "@example-two",
        name: "example-a",
        scopes: ["extensions:read"],
      },
    ],
    NOW,
    LIMITS,
  );
  assertEquals(
    viewLines(audit, "unused-unexpected")[1],
    "- @example-two/example-a: unused (never used)",
  );
  assertEquals(
    viewLines(audit, "expiring")[1],
    `- @puddleworks/example-a: expires ${ahead(1).slice(0, 10)}`,
  );
  const one = mixed();
  assertEquals(
    viewLines(one, "unused-unexpected")[1],
    "- example-a: unused (never used)",
  );
});

Deno.test("all view: the audit's own lines", () => {
  const audit = mixed();
  assertEquals(viewLines(audit, "all"), auditLines(audit));
});
