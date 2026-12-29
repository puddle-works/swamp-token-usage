/**
 * Tests for the three puddlerouter recipes (AC10, AC11): each workflow's tag
 * and step, read the way @puddleworks/recipes reads a pack, each agreed phrase
 * matched by its own recipe only, and each agreed answer and the empty answer
 * rendered exactly from the method's output.
 *
 * The matching and rendering rules are copied from the recipe engine
 * (@puddleworks/recipes, models/_lib/config.ts: whole-turn, case-insensitive
 * patterns; each, template and empty). The real router is tried after
 * publishing.
 *
 * @module
 */
import { assertEquals } from "jsr:@std/assert@1.0.19";
import { parse } from "jsr:@std/yaml@1.0.9";
import { stub } from "jsr:@std/testing@1.0.21/mock";
import { GlobalArgsSchema, io, model } from "./swamp_token_usage.ts";

interface Tag {
  id: string;
  extension: string;
  pattern: string;
  dataName: string;
  inputs: Record<string, unknown>;
  each: { path: string; line: string };
  template: string;
  empty: string;
  source: { url: string; version: number };
}
interface Recipe {
  file: string;
  tag: Tag;
  method: string;
  definition: string;
  fixed: Record<string, string>;
}

const ROOT = new URL("../../", import.meta.url);
const SPEC = JSON.parse(
  Deno.readTextFileSync(
    new URL(
      "spec/requests/f3b19c89-1f7a-4740-b708-485ae198228f/outcome-spec.v1.json",
      ROOT,
    ),
  ),
);
const AGREED: Array<{ phrase: string; answer: string }> =
  SPEC.specification.recipe.examples;
const WHEN_EMPTY: string = SPEC.specification.recipe.whenEmpty;

/** The recipes the manifest lists, read as a pack's workflows are read. */
function recipes(): Recipe[] {
  const manifest = parse(
    Deno.readTextFileSync(new URL("manifest.yaml", ROOT)),
  ) as { workflows: string[] };
  const out: Recipe[] = [];
  for (const file of manifest.workflows) {
    const wf = parse(
      Deno.readTextFileSync(new URL(`workflows/${file}`, ROOT)),
    ) as {
      tags?: Record<string, string>;
      jobs: Array<{ steps: Array<{ task: Record<string, unknown> }> }>;
    };
    const raw = wf.tags?.puddlerouterRecipe;
    if (raw === undefined) continue;
    const steps = wf.jobs.flatMap((j) => j.steps);
    assertEquals(steps.length, 1, `${file}: exactly one step`);
    const task = steps[0].task;
    assertEquals(task.type, "model_method", file);
    const fixed: Record<string, string> = {};
    for (const [k, v] of Object.entries(task.inputs ?? {})) {
      assertEquals(typeof v, "string", `${file}: ${k}`);
      assertEquals(String(v).includes("${{"), false, `${file}: ${k} fixed`);
      fixed[k] = String(v);
    }
    out.push({
      file,
      tag: JSON.parse(raw),
      method: String(task.methodName),
      definition: String(task.modelIdOrName),
      fixed,
    });
  }
  return out;
}

/** The engine's whole-turn, case-insensitive match. */
const wholeTurn = (source: string) => new RegExp(`^(?:${source})$`, "i");

function pick(value: unknown, path: string): unknown {
  let v = value;
  for (const key of path.split(".")) {
    if (typeof v !== "object" || v === null) return undefined;
    v = (v as Record<string, unknown>)[key];
  }
  return v;
}
function fill(template: string, data: unknown): string {
  return template.replace(/\{([\w.]+)\}/g, (_w, path) => {
    const v = pick(data, path);
    return v === undefined || v === null ? "" : String(v);
  });
}
/** The engine's rendering of a recipe's answer from the stored data. */
function render(tag: Tag, attrs: Record<string, unknown>): string {
  const items = pick(attrs, tag.each.path);
  const list = Array.isArray(items) ? items : [];
  if (list.length === 0 && tag.empty !== undefined) return tag.empty;
  const lines = list.slice(0, 20).map((i) => fill(tag.each.line, i))
    .concat(list.length > 20 ? [`… and ${list.length - 20} more`] : [])
    .join("\n");
  return fill(tag.template, { ...attrs, count: list.length, lines });
}

/** Run a recipe's method the way the router does, and render its data. */
async function answer(
  r: Recipe,
  stored: Record<string, Record<string, unknown> | null>,
  settings: Record<string, unknown>,
): Promise<string> {
  const ctx = {
    globalArgs: GlobalArgsSchema.parse(settings),
    logger: { info: () => {}, warn: () => {} },
    writeResource: (
      _spec: string,
      name: string,
      data: Record<string, unknown>,
    ) => {
      stored[name] = data;
      return Promise.resolve({ name });
    },
    readResource: (name: string) => Promise.resolve(stored[name] ?? null),
  };
  const method = model.methods[r.method as keyof typeof model.methods];
  // swamp parses a step's inputs with the method's schema, defaults and all.
  const args = method.arguments.parse(r.fixed);
  // deno-lint-ignore no-explicit-any
  await method.execute(args as any, ctx as any);
  return render(r.tag, stored[r.tag.dataName] ?? {});
}

const NOW = new Date("2026-12-29T12:00:00.000Z");
const token = (
  name: string,
  over: Record<string, unknown> = {},
): Record<string, unknown> => ({
  id: `tok-example-${name}`,
  name,
  keyPrefix: "swk_PLANTED_PREFIX",
  fingerprint: `fp-${name}`,
  enabled: true,
  expiresAt: null,
  createdAt: "2026-06-01T00:00:00.000Z",
  lastUsedAt: "2026-12-28T00:00:00.000Z",
  scopes: ["extensions:read"],
  mintedByTokenId: null,
  status: "active",
  ...over,
});

/** Six open and three closed made-up tokens, as the agreed audit example. */
const LISTING_A = [
  token("example-ci"),
  token("example-publish", { scopes: ["extensions:push", "tokens:mint"] }),
  token("example-ci-old", { lastUsedAt: "2026-10-02T09:00:00.000Z" }),
  token("example-docs"),
  token("example-serve", { scopes: ["serve:*"] }),
  token("example-reader"),
  token("example-old-1", { status: "expired" }),
  token("example-old-2", { status: "revoked" }),
  token("example-old-3", { status: "revoked" }),
];
const EXPECTED_A = [
  { name: "example-ci", scopes: ["extensions:read"], note: "CI" },
  { name: "example-publish", scopes: ["extensions:push"], note: "publishing" },
  { name: "example-ci-old", scopes: ["extensions:read"] },
  { name: "example-docs", scopes: ["extensions:read"] },
  { name: "example-serve", scopes: ["serve:*"] },
  { name: "example-reader", scopes: ["extensions:read"] },
];
/**
 * The expiring example can't come from audit A: there example-test-reader,
 * expiring 2027-01-05, would be a third flag in the audit answer. Audit B
 * adds it.
 */
const LISTING_B = [
  ...LISTING_A,
  token("example-test-reader", { expiresAt: "2027-01-05T00:00:00.000Z" }),
];
const EXPECTED_B = [
  ...EXPECTED_A,
  { name: "example-test-reader", scopes: ["extensions:read"] },
];

Deno.test("AC10: three recipes, each on a real method of the model's instance", () => {
  const rs = recipes();
  assertEquals(rs.map((r) => r.tag.id).sort(), [
    "swamp-token-audit",
    "swamp-token-expiring",
    "swamp-token-unused",
  ]);
  for (const r of rs) {
    assertEquals(r.definition, "swamp-token-usage-model", r.file);
    assertEquals(r.tag.extension, "@puddleworks/swamp-token-usage", r.file);
    assertEquals(r.method in model.methods, true, r.file);
    assertEquals(r.tag.inputs, {}, r.file);
    assertEquals(r.tag.empty, WHEN_EMPTY, r.file);
    assertEquals(r.tag.source, {
      url: SPEC.request.url,
      version: SPEC.specification.version,
    });
    assertEquals(/^[a-z0-9][a-z0-9-]*$/.test(r.tag.id), true, r.file);
  }
});

Deno.test("AC10: each agreed phrase matches its own recipe only", () => {
  const rs = recipes();
  const own: Record<string, string> = {
    "audit the swamp collective tokens": "swamp-token-audit",
    "are any swamp tokens unused or unexpected": "swamp-token-unused",
    "which swamp tokens expire soon": "swamp-token-expiring",
  };
  assertEquals(Object.keys(own).sort(), AGREED.map((e) => e.phrase).sort());
  for (const [phrase, id] of Object.entries(own)) {
    for (const variant of [phrase, phrase.toUpperCase(), `${phrase}?`]) {
      const hits = rs.filter((r) => wholeTurn(r.tag.pattern).test(variant))
        .map((r) => r.tag.id);
      assertEquals(hits, [id], variant);
    }
  }
  for (const other of ["audit the swamp collective tokens now", "tokens"]) {
    assertEquals(
      rs.filter((r) => wholeTurn(r.tag.pattern).test(other)).length,
      0,
      other,
    );
  }
});

Deno.test("AC10: the agreed answers, rendered from made-up audits", async () => {
  using _now = stub(io, "now", () => NOW);
  const byId = Object.fromEntries(recipes().map((r) => [r.tag.id, r]));
  const want = Object.fromEntries(AGREED.map((e) => [e.phrase, e.answer]));

  {
    using _swamp = stub(
      io,
      "runSwamp",
      () => Promise.resolve({ code: 0, stdout: JSON.stringify(LISTING_A) }),
    );
    const stored: Record<string, Record<string, unknown> | null> = {};
    const settings = { expectedTokens: EXPECTED_A };
    assertEquals(
      await answer(byId["swamp-token-audit"], stored, settings),
      want["audit the swamp collective tokens"],
    );
    assertEquals(
      await answer(byId["swamp-token-unused"], stored, settings),
      want["are any swamp tokens unused or unexpected"],
    );
  }
  {
    using _swamp = stub(
      io,
      "runSwamp",
      () => Promise.resolve({ code: 0, stdout: JSON.stringify(LISTING_B) }),
    );
    const stored: Record<string, Record<string, unknown> | null> = {};
    const settings = { expectedTokens: EXPECTED_B };
    await answer(byId["swamp-token-audit"], stored, settings);
    assertEquals(
      await answer(byId["swamp-token-expiring"], stored, settings),
      want["which swamp tokens expire soon"],
    );
  }
});

Deno.test("AC11: with no audit stored, the two stored-result phrases give whenEmpty", async () => {
  const byId = Object.fromEntries(recipes().map((r) => [r.tag.id, r]));
  for (const id of ["swamp-token-unused", "swamp-token-expiring"]) {
    const r = byId[id];
    assertEquals(r.method, "latest", id);
    assertEquals(await answer(r, {}, {}), WHEN_EMPTY, id);
  }
  assertEquals(byId["swamp-token-audit"].method, "audit");
});
