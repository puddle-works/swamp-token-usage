/**
 * Tests for @puddleworks/swamp-token-usage.
 *
 * Run with the "Test it" command in README.md.
 *
 * The first tests were generated with the draft; they are kept, changed only
 * where the agreed spec differs from the draft's guesses: the method is
 * `audit`, not `run`, and every setting has a default.
 *
 * @module
 */
import { assertEquals, assertRejects } from "jsr:@std/assert@1.0.19";
import { assertSpyCallArgs, stub } from "jsr:@std/testing@1.0.21/mock";
import {
  AuditSchema,
  behaviour,
  type GlobalArgs,
  GlobalArgsSchema,
  io,
  LatestArgsSchema,
  model,
  ResultSchema,
  RunArgsSchema,
  ViewSchema,
} from "./swamp_token_usage.ts";
import { listArgs } from "./_lib/listing.ts";

/** Values for the required inputs. */
const REQUIRED = {};

/** Working settings: every one has a default. */
const SETTINGS: GlobalArgs = GlobalArgsSchema.parse({});

const FIVE = Deno.readTextFileSync(
  new URL("./testdata/five-tokens.json", import.meta.url),
);
const NOW = new Date("2026-12-29T12:00:00.000Z");
const PLANTED = ["swk_PLANTED_PREFIX", "swk_PLANTED_VALUE", "tok-example"];

/** Every argument list any fake swamp was given, across all tests (AC9). */
const ALL_CALLS: string[][] = [];

type Reply = { code: number; stdout: string; stderr?: string };

/** A fake swamp answering per collective slug; records every call. */
function fakeSwamp(
  replies: Record<string, Reply>,
): (args: string[]) => Promise<Reply> {
  return (args) => {
    ALL_CALLS.push(args);
    const slug = args[args.indexOf("--collective") + 1];
    return Promise.resolve(replies[slug] ?? { code: 1, stdout: "{}" });
  };
}

interface Captured {
  writes: Array<
    { specName: string; name: string; data: Record<string, unknown> }
  >;
  logs: string[];
}

/** A method context that keeps what is written and logged. */
function context(
  globalArgs: GlobalArgs,
  stored: Record<string, Record<string, unknown> | null> = {},
) {
  const captured: Captured = { writes: [], logs: [] };
  const at =
    (level: string) => (message: string, props: Record<string, unknown>) => {
      captured.logs.push(`${level} ${message} ${JSON.stringify(props)}`);
    };
  return {
    captured,
    ctx: {
      globalArgs,
      logger: { info: at("info"), warn: at("warn") },
      writeResource: (
        specName: string,
        name: string,
        data: Record<string, unknown>,
      ) => {
        captured.writes.push({ specName, name, data });
        stored[name] = data;
        return Promise.resolve({ name });
      },
      readResource: (name: string) => Promise.resolve(stored[name] ?? null),
    },
  };
}

Deno.test("model type matches the app spec", () => {
  assertEquals(model.type, "@puddleworks/swamp-token-usage");
});

Deno.test("run arguments are exactly the specification inputs", () => {
  assertEquals(Object.keys(RunArgsSchema.shape).sort(), ["collectives"]);
});

Deno.test("run arguments apply the specification defaults", () => {
  assertEquals(RunArgsSchema.parse(REQUIRED), { collectives: "@puddleworks" });
});

Deno.test("run arguments reject values of the wrong type", () => {
  const wrong: Array<[string, unknown]> = [
    ["collectives", 1],
  ];
  for (const [name, value] of wrong) {
    assertEquals(
      RunArgsSchema.safeParse({ ...REQUIRED, [name]: value }).success,
      false,
      name,
    );
  }
});

Deno.test("every setting has the spec's default", () => {
  assertEquals(GlobalArgsSchema.parse({}), {
    expectedTokens: [],
    unusedDays: 30,
    expiringDays: 14,
  });
  assertEquals(Object.keys(GlobalArgsSchema.shape).sort(), [
    "expectedTokens",
    "expiringDays",
    "unusedDays",
  ]);
});

Deno.test("settings: limits are whole days, and may be given as text", () => {
  assertEquals(GlobalArgsSchema.parse({ unusedDays: "60" }).unusedDays, 60);
  for (
    const bad of [{ unusedDays: 0 }, { expiringDays: -1 }, { unusedDays: 1.5 }]
  ) {
    assertEquals(
      GlobalArgsSchema.safeParse(bad).success,
      false,
      JSON.stringify(bad),
    );
  }
});

Deno.test("P4, Q4: two expected entries with one collective and name are refused", () => {
  const twice = (a?: string, b?: string) => ({
    expectedTokens: [
      {
        ...(a === undefined ? {} : { collective: a }),
        name: "example-a",
        scopes: [],
      },
      {
        ...(b === undefined ? {} : { collective: b }),
        name: "example-a",
        scopes: [],
      },
    ],
  });
  const pairs: Array<[string | undefined, string | undefined]> = [
    ["puddleworks", "@puddleworks"],
    [undefined, "puddleworks"],
    [undefined, "@puddleworks"],
    [undefined, undefined],
  ];
  for (const [a, b] of pairs) {
    const parsed = GlobalArgsSchema.safeParse(twice(a, b));
    assertEquals(parsed.success, false, `${a} ${b}`);
    assertEquals(
      JSON.stringify(parsed.error?.issues).includes("@puddleworks/example-a"),
      true,
    );
  }
  assertEquals(
    GlobalArgsSchema.safeParse(twice("@example-two", undefined)).success,
    true,
  );
});

Deno.test("the model has exactly the audit and latest methods", () => {
  assertEquals(Object.keys(model.methods).sort(), ["audit", "latest"]);
  assertEquals(Object.keys(LatestArgsSchema.shape), ["view"]);
  assertEquals(LatestArgsSchema.parse({}), { view: "all" });
});

const EMPTY_AUDIT = {
  args: { collectives: "@puddleworks" },
  auditedAt: NOW.toISOString(),
  settings: { unusedDays: 30, expiringDays: 14, expectedCount: 0 },
  collectives: [],
  unread: [],
  verdict: null,
  counts: {
    unexpected: 0,
    missing: 0,
    scopeMismatch: 0,
    unused: 0,
    expiring: 0,
    total: 0,
  },
  items: [],
};

Deno.test("run writes one result resource with the arguments it ran with", async () => {
  using auditStub = stub(
    behaviour,
    "audit",
    () => Promise.resolve(AuditSchema.parse(EMPTY_AUDIT)),
  );
  const args = RunArgsSchema.parse(REQUIRED);
  const { ctx, captured } = context(SETTINGS);
  const out = await model.methods.audit.execute(args, ctx);
  assertEquals(out.dataHandles.length, 1);
  assertSpyCallArgs(auditStub, 0, [args, SETTINGS]);
  assertEquals(captured.writes.length, 1);
  assertEquals(captured.writes[0].specName, "audit");
  assertEquals(captured.writes[0].name, "audit");
  assertEquals(captured.writes[0].data.args, args);
  assertEquals(ResultSchema.safeParse(captured.writes[0].data).success, true);
});

Deno.test("AC1: audit records each of five tokens and stores a dated result", async () => {
  using _swamp = stub(
    io,
    "runSwamp",
    fakeSwamp({ puddleworks: { code: 0, stdout: FIVE } }),
  );
  using _now = stub(io, "now", () => NOW);
  const { ctx, captured } = context(SETTINGS);
  await model.methods.audit.execute(RunArgsSchema.parse({}), ctx);
  const audit = AuditSchema.parse(captured.writes[0].data);
  assertEquals(audit.auditedAt, "2026-12-29T12:00:00.000Z");
  const tokens = audit.collectives[0].tokens;
  assertEquals(tokens.map((t) => t.name), [
    "example-ci",
    "example-publish",
    "example-ci-old",
    "example-test-reader",
    "example-old-revoked",
  ]);
  assertEquals(tokens[1], {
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
  assertEquals(tokens[2].mintedBy, "a token not in this listing");
  assertEquals(tokens[2].enabled, false);
  assertEquals(tokens[3].lastUsed, null);
  assertEquals(tokens[4].closed, true);
  assertEquals(audit.collectives[0].counts, { active: 4, closed: 1 });
  // With no expected list, every active token is unexpected.
  assertEquals(audit.counts.unexpected, 4);
  assertEquals(audit.verdict, "flags found");
  assertEquals(
    audit.items[0].text,
    `@puddleworks tokens at 2026-12-29 12:00 UTC: 4 active, 1 closed. Flags: ${audit.counts.total}.`,
  );
});

Deno.test("audit refuses a bad collective before anything runs", async () => {
  const calls: string[][] = [];
  using _swamp = stub(io, "runSwamp", (args: string[]) => {
    calls.push(args);
    return Promise.resolve({ code: 0, stdout: "[]" });
  });
  const { ctx, captured } = context(SETTINGS);
  await assertRejects(() =>
    model.methods.audit.execute({ collectives: "@Bad Name" }, ctx)
  );
  assertEquals(calls, []);
  assertEquals(captured.writes, []);
});

// swamp writes its errors as JSON on standard error, as these do.
const SIGNED_OUT: Reply = {
  code: 1,
  stdout: "",
  stderr: JSON.stringify({
    error: "swamp requires an account swk_PLANTED_VALUE_7",
    code: "auth_gate_blocked",
    reason: { kind: "no_credential" },
  }),
};
const NO_ACCESS: Reply = {
  code: 1,
  stdout: "",
  stderr: JSON.stringify({
    error: "You do not have permission to list tokens swk_PLANTED_VALUE_6",
  }),
};

Deno.test("AC7: an unread collective is said so, stores nothing, and the rest is audited", async () => {
  using _swamp = stub(
    io,
    "runSwamp",
    fakeSwamp({
      "example-two": NO_ACCESS,
      puddleworks: { code: 0, stdout: FIVE },
    }),
  );
  using _now = stub(io, "now", () => NOW);
  const { ctx, captured } = context(SETTINGS);
  await model.methods.audit.execute(
    { collectives: "@example-two,@puddleworks" },
    ctx,
  );
  const audit = AuditSchema.parse(captured.writes[0].data);
  assertEquals(audit.collectives[0].status, "no-access");
  assertEquals(audit.collectives[0].tokens, []);
  assertEquals(audit.collectives[0].flags, []);
  assertEquals(audit.collectives[0].counts, undefined);
  assertEquals(audit.collectives[1].tokens.length, 5);
  assertEquals(audit.unread.map((u) => u.collective), ["@example-two"]);
  assertEquals(audit.items[0].text.startsWith("@example-two: "), true);
  for (const view of ["unused-unexpected", "expiring"] as const) {
    await model.methods.latest.execute({ view }, ctx);
    const answer = ViewSchema.parse(captured.writes.at(-1)!.data);
    assertEquals(answer.items[1].text.startsWith("@example-two: "), true, view);
  }
});

Deno.test("AC7: no sign-in for every collective gives no verdict and no all-clear", async () => {
  using _swamp = stub(
    io,
    "runSwamp",
    fakeSwamp({ puddleworks: SIGNED_OUT, "example-two": SIGNED_OUT }),
  );
  using _now = stub(io, "now", () => NOW);
  const { ctx, captured } = context(SETTINGS);
  await model.methods.audit.execute(
    { collectives: "puddleworks,example-two" },
    ctx,
  );
  const audit = AuditSchema.parse(captured.writes[0].data);
  assertEquals(audit.verdict, null);
  assertEquals(audit.items.at(-1)!.text, "No collective could be listed.");
  for (const view of ["unused-unexpected", "expiring"] as const) {
    await model.methods.latest.execute({ view }, ctx);
    const lines = ViewSchema.parse(captured.writes.at(-1)!.data).items.map((
      i,
    ) => i.text);
    assertEquals(lines.at(-1), "No collective could be listed.", view);
    assertEquals(
      lines.some((l) => /^No (unused|unexpected|tokens expire)/.test(l)),
      false,
      view,
    );
  }
});

Deno.test("Q1: an unread collective stays within the first 20 lines with 25 flags", async () => {
  const many = JSON.stringify(
    Array.from({ length: 25 }, (_, i) => ({
      id: `tok-example-m${i}`,
      name: `example-m${String(i).padStart(2, "0")}`,
      keyPrefix: `swk_PLANTED_PREFIX_m${i}`,
      fingerprint: `fp-example-m${i}`,
      enabled: true,
      expiresAt: "2027-01-02T00:00:00.000Z",
      createdAt: "2026-01-01T00:00:00.000Z",
      lastUsedAt: null,
      scopes: [],
      mintedByTokenId: null,
      status: "active",
    })),
  );
  using _swamp = stub(
    io,
    "runSwamp",
    fakeSwamp({
      puddleworks: { code: 0, stdout: many },
      "example-two": NO_ACCESS,
    }),
  );
  using _now = stub(io, "now", () => NOW);
  const { ctx, captured } = context(SETTINGS);
  await model.methods.audit.execute(
    { collectives: "puddleworks,example-two" },
    ctx,
  );
  const audit = AuditSchema.parse(captured.writes[0].data);
  const within20 = (items: { text: string }[]) =>
    items.slice(0, 20).some((i) => i.text.startsWith("@example-two: "));
  assertEquals(audit.items.length > 20, true);
  assertEquals(within20(audit.items), true);
  for (const view of ["unused-unexpected", "expiring"] as const) {
    await model.methods.latest.execute({ view }, ctx);
    const items = ViewSchema.parse(captured.writes.at(-1)!.data).items;
    assertEquals(items.length > 20, true, view);
    assertEquals(within20(items), true, view);
  }
});

Deno.test("both methods log on entry, and an unread collective is a warning", async () => {
  const { ctx, captured } = context(SETTINGS);
  const seen: number[] = [];
  using _swamp = stub(io, "runSwamp", (args: string[]) => {
    seen.push(captured.logs.length);
    return fakeSwamp({
      "example-two": NO_ACCESS,
      puddleworks: { code: 0, stdout: FIVE },
    })(args);
  });
  using _now = stub(io, "now", () => NOW);
  await model.methods.audit.execute(
    { collectives: "@example-two,@puddleworks" },
    ctx,
  );
  // Something is logged before the first listing starts.
  assertEquals(seen[0] > 0, true);
  assertEquals(captured.logs[0].startsWith("info "), true);
  const unread = captured.logs.filter((l) => l.includes("@example-two"));
  const listed = captured.logs.filter((l) => l.includes("listed"));
  assertEquals(unread.some((l) => l.startsWith("warn ")), true);
  assertEquals(listed.every((l) => l.startsWith("info ")), true);
  const before = captured.logs.length;
  await model.methods.latest.execute({ view: "expiring" }, ctx);
  assertEquals(captured.logs.length - before >= 2, true);
});

Deno.test("AC8: no token value or key prefix in any answer, result, log or error", async () => {
  const replies: Array<Record<string, Reply>> = [
    { puddleworks: { code: 0, stdout: FIVE } },
    { puddleworks: SIGNED_OUT },
    { puddleworks: NO_ACCESS },
    { puddleworks: { code: 1, stdout: "garbage swk_PLANTED_VALUE_5" } },
  ];
  for (const reply of replies) {
    using _swamp = stub(io, "runSwamp", fakeSwamp(reply));
    using _now = stub(io, "now", () => NOW);
    const { ctx, captured } = context(SETTINGS);
    await model.methods.audit.execute({ collectives: "@puddleworks" }, ctx);
    for (const view of ["all", "unused-unexpected", "expiring"] as const) {
      await model.methods.latest.execute({ view }, ctx);
    }
    assertEquals(captured.logs.length > 0, true);
    const text = JSON.stringify(captured);
    for (const p of PLANTED) assertEquals(text.includes(p), false, p);
  }
  using _swamp = stub(
    io,
    "runSwamp",
    () => Promise.reject(new Error("swk_PLANTED_VALUE_4")),
  );
  const { ctx, captured } = context(SETTINGS);
  await model.methods.audit.execute({ collectives: "@puddleworks" }, ctx);
  assertEquals(JSON.stringify(captured).includes("swk_PLANTED"), false);
  const err = await assertRejects(() =>
    model.methods.audit.execute({ collectives: "swk_PLANTED;x" }, ctx)
  );
  assertEquals((err as Error).message.includes("swk_PLANTED"), false);
  // A token pasted as the input is not logged either.
  assertEquals(captured.logs.join("\n").includes("swk_PLANTED"), false);
});

Deno.test("AC11: latest with no audit stored writes no items", async () => {
  const { ctx, captured } = context(SETTINGS);
  for (const view of ["all", "unused-unexpected", "expiring"] as const) {
    await model.methods.latest.execute({ view }, ctx);
    const w = captured.writes.at(-1)!;
    assertEquals(w.specName, "view");
    assertEquals(w.name, `latest-${view}`);
    assertEquals(ViewSchema.parse(w.data), {
      view,
      auditedAt: null,
      items: [],
    });
  }
});

Deno.test("latest runs no command", async () => {
  const calls: string[][] = [];
  using _swamp = stub(io, "runSwamp", (args: string[]) => {
    calls.push(args);
    return Promise.resolve({ code: 0, stdout: "[]" });
  });
  const { ctx } = context(SETTINGS, { audit: AuditSchema.parse(EMPTY_AUDIT) });
  await model.methods.latest.execute({ view: "all" }, ctx);
  assertEquals(calls, []);
});

Deno.test("AC9: every command any test ran was the token listing", () => {
  assertEquals(ALL_CALLS.length > 0, true);
  for (const args of ALL_CALLS) assertEquals(args, listArgs(`@${args[4]}`));
});

Deno.test("AC9: the code starts one program, swamp, with no other subcommand", async () => {
  const sources: string[] = [];
  const walk = async (dir: URL) => {
    for await (const e of Deno.readDir(dir)) {
      const url = new URL(e.name + (e.isDirectory ? "/" : ""), dir);
      if (e.isDirectory) {
        if (e.name !== "testdata") await walk(url);
      } else if (e.name.endsWith(".ts") && !e.name.endsWith("_test.ts")) {
        sources.push(await Deno.readTextFile(url));
      }
    }
  };
  await walk(new URL("./", import.meta.url));
  const all = sources.join("\n");
  assertEquals(all.match(/new Deno\.Command\(/g)?.length, 1);
  assertEquals(/new Deno\.Command\("swamp",/.test(all), true);
  const rest = all.replace(/new Deno\.Command\(/g, "");
  assertEquals(
    /Deno\.(run|spawn|Command)\b|child_process|Deno\.ChildProcess/.test(rest),
    false,
  );
  for (const word of ["revoke", "delete", "create", "mint", "renew"]) {
    assertEquals(new RegExp(`["'\`]${word}["'\`]`).test(all), false, word);
  }
  // The one argument list is the listing's.
  assertEquals(
    /\["auth", "token", "list", "--collective", [a-z]+, "--json"\]/.test(all),
    true,
  );
});
