/**
 * Tests for reading swamp's token listing: the collectives input, the one
 * command that is run, the three ways it fails, and which fields are kept.
 *
 * @module
 */
import {
  assertEquals,
  assertRejects,
  assertThrows,
} from "jsr:@std/assert@1.0.19";
import {
  listArgs,
  listCollective,
  parseCollectives,
  REASONS,
  type RunSwamp,
} from "./_lib/listing.ts";

const FIVE = Deno.readTextFileSync(
  new URL("./testdata/five-tokens.json", import.meta.url),
);

/** A fake swamp that answers every call with one reply and records the calls. */
function fake(
  code: number,
  stdout: string,
  stderr = "",
): RunSwamp & { calls: string[][] } {
  const calls: string[][] = [];
  const run = (args: string[]) => {
    calls.push(args);
    return Promise.resolve({ code, stdout, stderr });
  };
  return Object.assign(run, { calls });
}

Deno.test("collectives: default, @ optional, trimmed, de-duplicated", () => {
  assertEquals(parseCollectives("@puddleworks"), ["@puddleworks"]);
  assertEquals(parseCollectives(" puddleworks , @example-two,puddleworks "), [
    "@puddleworks",
    "@example-two",
  ]);
});

Deno.test("collectives: anything but a collective name is refused", () => {
  for (const bad of ["", " , ", "@Bad Name", "a;b", "--json", "@", "a/b"]) {
    assertThrows(() => parseCollectives(bad), Error, undefined, bad);
  }
});

Deno.test("the only command is the token listing of one collective", () => {
  assertEquals(listArgs("@puddleworks"), [
    "auth",
    "token",
    "list",
    "--collective",
    "puddleworks",
    "--json",
  ]);
});

Deno.test("a listing keeps the spec's fields and drops key prefix, key and id", async () => {
  const swamp = fake(0, FIVE);
  const listing = await listCollective("@puddleworks", swamp);
  assertEquals(swamp.calls, [listArgs("@puddleworks")]);
  if (listing.status !== "listed") throw new Error("not listed");
  assertEquals(listing.tokens.length, 5);
  for (const t of listing.tokens) {
    assertEquals(Object.keys(t).sort(), [
      "closed",
      "created",
      "enabled",
      "expires",
      "fingerprint",
      "lastUsed",
      "mintedBy",
      "name",
      "scopes",
      "status",
    ]);
  }
  const text = JSON.stringify(listing);
  for (const planted of ["swk_PLANTED", "tok-example"]) {
    assertEquals(text.includes(planted), false, planted);
  }
  const publish = listing.tokens.find((t) => t.name === "example-publish")!;
  assertEquals(publish, {
    name: "example-publish",
    status: "active",
    enabled: true,
    scopes: ["extensions:push", "tokens:mint"],
    created: "2026-10-01T10:00:00.000Z",
    expires: "2027-06-30T00:00:00.000Z",
    lastUsed: "2026-12-20T09:00:00.000Z",
    fingerprint: "fp-example-2",
    mintedBy: "example-ci",
    closed: false,
  });
  const old = listing.tokens.find((t) => t.name === "example-ci-old")!;
  assertEquals(old.mintedBy, "a token not in this listing");
  assertEquals(old.enabled, false);
  const ci = listing.tokens.find((t) => t.name === "example-ci")!;
  assertEquals(ci.mintedBy, null);
  const revoked = listing.tokens.find((t) => t.name === "example-old-revoked")!;
  assertEquals(revoked.closed, true);
});

Deno.test("no sign-in, no access and anything else get fixed reasons", async () => {
  const planted = "swk_PLANTED_VALUE_9";
  const cases: Array<[number, string, string]> = [
    [
      1,
      JSON.stringify({
        error: `swamp requires a swamp-club.com account ${planted}`,
        code: "auth_gate_blocked",
        reason: { kind: "no_credential" },
      }),
      "no-sign-in",
    ],
    [
      1,
      JSON.stringify({
        error:
          `You do not have permission to list tokens for collective "x". ${planted}`,
      }),
      "no-access",
    ],
    [
      1,
      JSON.stringify({ error: `Collective "x" not found. ${planted}` }),
      "no-access",
    ],
    [1, `not json ${planted}`, "failed"],
    [0, `not json ${planted}`, "failed"],
    [0, JSON.stringify({ tokens: [] }), "failed"],
    [0, JSON.stringify([{ name: "example-x", key: planted }]), "failed"],
    [-1, "", "failed"],
  ];
  for (const [code, stdout, status] of cases) {
    const listing = await listCollective("@puddleworks", fake(code, stdout));
    assertEquals(listing.status, status, stdout);
    if (listing.status === "listed") continue;
    assertEquals(listing.reason, REASONS[listing.status]);
    assertEquals(JSON.stringify(listing).includes(planted), false);
  }
});

Deno.test("swamp's error on standard error, as it really writes it, is classified", async () => {
  const planted = "swk_PLANTED_VALUE_9";
  const cases: Array<[string, string]> = [
    [
      JSON.stringify(
        {
          error: `swamp requires a swamp-club.com account to run. ${planted}`,
          code: "auth_gate_blocked",
          reason: { kind: "no_credential" },
          temporary: false,
        },
        null,
        2,
      ),
      "no-sign-in",
    ],
    [
      JSON.stringify(
        {
          error:
            `You do not have permission to list tokens for collective "x". Only owners and admins can manage collective API tokens. ${planted}`,
        },
        null,
        2,
      ),
      "no-access",
    ],
    [JSON.stringify({ error: `Collective "x" not found.` }), "no-access"],
    [`plain text ${planted}`, "failed"],
    [
      `${
        JSON.stringify(
          {
            error:
              `You do not have permission to list tokens for collective "x".`,
          },
          null,
          2,
        )
      }\nA new version of swamp is available. ${planted}`,
      "no-access",
    ],
    [
      `Notice: ${planted}\n${
        JSON.stringify({ error: `Collective "x" not found.` })
      }`,
      "no-access",
    ],
  ];
  for (const [stderr, status] of cases) {
    const listing = await listCollective("@puddleworks", fake(1, "", stderr));
    assertEquals(listing.status, status, stderr);
    assertEquals(JSON.stringify(listing).includes(planted), false);
  }
});

Deno.test("a swamp that throws is a failed listing, not an error", async () => {
  const listing = await listCollective(
    "@puddleworks",
    () => Promise.reject(new Error("swk_PLANTED_VALUE_8")),
  );
  assertEquals(listing, { status: "failed", reason: REASONS.failed });
});

Deno.test("a bad collective never reaches swamp", async () => {
  const swamp = fake(0, "[]");
  await assertRejects(() => listCollective("@a;b", swamp));
  assertEquals(swamp.calls, []);
});
