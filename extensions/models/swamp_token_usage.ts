/**
 * @puddleworks/swamp-token-usage — Audit swamp collective credentials
 *
 * For one or more swamp collectives, read each collective API token's metadata
 * through swamp's own token listing and the sign-in already on the computer,
 * compare it with the expected-token list in the calling repo's settings, flag
 * unexpected, missing, scope-mismatched, unused and expiring tokens, and store
 * a dated result that later questions are answered from; it never creates,
 * revokes or deletes a token, and never stores or shows a token's value or key
 * prefix.
 *
 * Output: One dated audit stored per run. For each collective: its tokens, or
 * why it could not be read (no sign-in, or no access) with nothing stored for
 * that collective while the others are still audited. Each token with its name,
 * status (active, expired or revoked), enabled, scopes, created, expires, last
 * used, fingerprint and the token that minted it, never its value or key
 * prefix; expired and revoked tokens are listed as closed. The flags:
 * unexpected (an active token not in the expected list), missing (an expected
 * token absent, expired or revoked), scope mismatch (naming the extra and the
 * absent scopes), unused (never used, or not used within the unused limit, with
 * its last use) and expiring (within the expiring limit, with its date). A
 * verdict of all as expected or flags found, with a count per flag. A latest
 * method answers from the last stored audit alone, as the whole audit, the
 * unused and unexpected tokens, or the tokens expiring soon.
 *
 * Out of scope:
 * - Creating, revoking, deleting or renewing tokens; the owner does that by
 * hand
 * - swamp serve tokens, which @puddleworks/serve-token-expiry covers
 * - Where tokens are stored, such as GitHub secrets or vaults; the note in the
 * expected list is not checked
 * - Personal sign-ins and tokens of other services
 *
 * The one program it starts is swamp, for `auth token list --collective C
 * --json` and nothing else. No behavior type wraps the token listing, so this
 * is the listing itself, not a way around one. `latest` starts nothing.
 *
 * @module
 */
import { z } from "npm:zod@4";
import { type Audit, buildAudit, normaliseCollective } from "./_lib/audit.ts";
import { type View, viewLines, VIEWS } from "./_lib/answers.ts";
import {
  listCollective,
  parseCollectives,
  type RunSwamp,
  SLUG,
  type SwampReply,
} from "./_lib/listing.ts";

/** One expected token in the settings. */
export const ExpectedTokenSchema = z.object({
  collective: z.string().refine(
    (c) => SLUG.test(c.trim().toLowerCase().replace(/^@/, "")),
    "collective must be a collective's name, such as @puddleworks",
  ).optional().describe("Its collective; @puddleworks when left out"),
  name: z.string().min(1).describe("Its name, matched exactly"),
  scopes: z.array(z.string()).describe("Its scopes, compared as written"),
  note: z.string().optional().describe("Where it is used; not checked"),
});

/** Settings fixed once per model instance by the builder, not the person running it. */
export const GlobalArgsSchema = z.object({
  expectedTokens: z.array(ExpectedTokenSchema).superRefine((list, ctx) => {
    const seen = new Set<string>();
    for (const [i, t] of list.entries()) {
      const key = `${normaliseCollective(t.collective)}/${t.name}`;
      if (seen.has(key)) {
        ctx.addIssue({
          code: "custom",
          path: [i],
          message: `${key} is listed twice: give each expected token once`,
        });
      }
      seen.add(key);
    }
  }).default([]).describe(
    "The tokens you expect, as a list: per token its collective (default @puddleworks), its name, its scopes and a note on where it is used. Kept in the calling repo, never in the extension's repo; the note is not checked. With none set, every active token is flagged unexpected.",
  ),
  unusedDays: z.coerce.number().int().min(1).default(30).describe(
    "An active token not used for more than this many days, or never used, is flagged unused. Default 30.",
  ),
  expiringDays: z.coerce.number().int().min(0).default(14).describe(
    "An active token that expires within this many days is flagged expiring. Default 14.",
  ),
});
/** The settings, as the methods receive them. */
export type GlobalArgs = z.infer<typeof GlobalArgsSchema>;

/** Arguments for `audit` — one per specification input. */
export const RunArgsSchema = z.object({
  collectives: z.string().default("@puddleworks").describe(
    "The collectives to audit, comma-separated, with or without the leading @. Defaults to @puddleworks.",
  ),
});
/** The inputs of one audit. */
export type RunArgs = z.infer<typeof RunArgsSchema>;

/** Arguments for `latest`. */
export const LatestArgsSchema = z.object({
  view: z.enum(VIEWS).default("all").describe(
    "What to answer from the last stored audit: all of it, the unused and unexpected tokens, or the tokens expiring soon",
  ),
});
/** The inputs of one `latest`. */
export type LatestArgs = z.infer<typeof LatestArgsSchema>;

const TokenSchema = z.object({
  name: z.string(),
  status: z.string(),
  enabled: z.boolean(),
  scopes: z.array(z.string()),
  created: z.string(),
  expires: z.string().nullable(),
  lastUsed: z.string().nullable(),
  fingerprint: z.string(),
  mintedBy: z.string().nullable(),
  closed: z.boolean(),
});
const FlagSchema = z.object({
  kind: z.enum([
    "unexpected",
    "missing",
    "scopeMismatch",
    "unused",
    "expiring",
  ]),
  name: z.string(),
  fingerprint: z.string().nullable(),
  detail: z.string(),
});
const UnreadStatus = z.enum(["no-sign-in", "no-access", "failed"]);
const LineSchema = z.object({ text: z.string() });

/** One stored audit: every collective asked for, its flags and the answer. */
export const AuditSchema = z.object({
  args: RunArgsSchema,
  auditedAt: z.iso.datetime(),
  settings: z.object({
    unusedDays: z.number(),
    expiringDays: z.number(),
    expectedCount: z.number(),
  }),
  collectives: z.array(z.object({
    collective: z.string(),
    status: z.union([z.literal("listed"), UnreadStatus]),
    reason: z.string().optional(),
    counts: z.object({ active: z.number(), closed: z.number() }).optional(),
    tokens: z.array(TokenSchema),
    flags: z.array(FlagSchema),
  })),
  unread: z.array(z.object({
    collective: z.string(),
    status: UnreadStatus,
    reason: z.string(),
  })),
  verdict: z.enum(["all as expected", "flags found"]).nullable(),
  counts: z.object({
    unexpected: z.number(),
    missing: z.number(),
    scopeMismatch: z.number(),
    unused: z.number(),
    expiring: z.number(),
    total: z.number(),
  }),
  items: z.array(LineSchema),
});

/**
 * One run's result. One dated audit stored per run. For each collective: its
 * tokens, or why it could not be read (no sign-in, or no access) with nothing
 * stored for that collective while the others are still audited. Each token
 * with its name, status (active, expired or revoked), enabled, scopes, created,
 * expires, last used, fingerprint and the token that minted it, never its value
 * or key prefix; expired and revoked tokens are listed as closed. The flags,
 * a verdict of all as expected or flags found (none when no collective was
 * listed), a count per flag, and the answer, one line an item.
 */
export const ResultSchema = AuditSchema;
/** One run's result, as written to the audit resource. */
export type Result = z.infer<typeof ResultSchema>;

/** One answer from the last stored audit. */
export const ViewSchema = z.object({
  view: z.enum(VIEWS),
  auditedAt: z.string().nullable(),
  items: z.array(LineSchema),
});
/** One answer from the last stored audit. */
export type ViewResult = z.infer<typeof ViewSchema>;

/** How long one listing may take before it counts as failed, in milliseconds. */
export const LIST_TIMEOUT_MS = 8_000;

/**
 * Runs swamp with a time limit. Standard error is passed back only so a
 * failure can be told apart; it is never stored or logged.
 */
export const realSwamp: RunSwamp = async (args) => {
  try {
    // swamp-quality-ignore deno-command: the token listing is read through swamp itself; arguments are a list, never a shell line
    const r = await new Deno.Command("swamp", {
      args,
      stdin: "null",
      stdout: "piped",
      stderr: "piped",
      signal: AbortSignal.timeout(LIST_TIMEOUT_MS),
    }).output();
    const text = new TextDecoder();
    return {
      code: r.code,
      stdout: text.decode(r.stdout),
      stderr: text.decode(r.stderr),
    };
  } catch {
    const stopped: SwampReply = { code: -1, stdout: "" };
    return stopped;
  }
};

/** What the methods read from outside. Tests swap these. */
export const io = {
  /** Runs swamp. */
  runSwamp: realSwamp as RunSwamp,
  /** The time now. */
  now: (): Date => new Date(),
};

/** Audit the collectives asked for, one listing each, in the order given. */
async function audit(args: RunArgs, settings: GlobalArgs): Promise<Result> {
  const collectives = parseCollectives(args.collectives);
  const listings = [];
  for (const collective of collectives) {
    listings.push({
      collective,
      listing: await listCollective(collective, io.runSwamp),
    });
  }
  const built: Audit = buildAudit(listings, settings.expectedTokens, io.now(), {
    unusedDays: settings.unusedDays,
    expiringDays: settings.expiringDays,
  });
  return { args, ...built };
}

/** Answer from the last stored audit, or with no lines when there is none. */
function latest(args: LatestArgs, stored: Result | null): ViewResult {
  if (!stored) return { view: args.view, auditedAt: null, items: [] };
  return {
    view: args.view,
    auditedAt: stored.auditedAt,
    items: viewLines(stored, args.view as View).map((text) => ({ text })),
  };
}

/** What the methods call. Tests swap these to check the wiring without the real behaviour. */
export const behaviour = { audit, latest };

interface MethodContext {
  globalArgs: GlobalArgs;
  logger?: {
    info: (message: string, props: Record<string, unknown>) => void;
    warn: (message: string, props: Record<string, unknown>) => void;
  };
  writeResource: (
    specName: string,
    name: string,
    data: Record<string, unknown>,
  ) => Promise<{ name: string }>;
  readResource?: (name: string) => Promise<Record<string, unknown> | null>;
}

/** The `@puddleworks/swamp-token-usage` model: `audit` lists and checks the tokens, `latest` answers from the last audit. */
export const model = {
  type: "@puddleworks/swamp-token-usage",
  version: "2026.12.29.1",
  globalArguments: GlobalArgsSchema,
  resources: {
    audit: {
      description:
        "One dated audit stored per run. For each collective: its tokens, " +
        "or why it could not be read (no sign-in, or no access) with " +
        "nothing stored for that collective while the others are still " +
        "audited. Each token with its name, status, enabled, scopes, " +
        "created, expires, last used, fingerprint and the token that " +
        "minted it, never its value or key prefix. The flags, a verdict, " +
        "a count per flag and the answer.",
      schema: AuditSchema,
      lifetime: "infinite" as const,
      garbageCollection: 30,
    },
    view: {
      description:
        "One answer from the last stored audit: all of it, the unused and " +
        "unexpected tokens, or the tokens expiring soon; no lines when no " +
        "audit has been run.",
      schema: ViewSchema,
      lifetime: "infinite" as const,
      garbageCollection: 5,
    },
  },
  methods: {
    audit: {
      description:
        "For one or more swamp collectives, read each collective API " +
        "token's metadata through swamp's own token listing and the sign-in " +
        "already on the computer, compare it with the expected-token list " +
        "in the settings, flag unexpected, missing, scope-mismatched, " +
        "unused and expiring tokens, and store a dated result. It never " +
        "creates, revokes or deletes a token, and never stores or shows a " +
        "token's value or key prefix.",
      arguments: RunArgsSchema,
      execute: async (args: RunArgs, context: MethodContext) => {
        // Checked first, so an input that isn't a collective is never logged.
        const collectives = parseCollectives(args.collectives);
        context.logger?.info(
          "Listing the tokens of {collectives}, up to 8 s each",
          { collectives: collectives.join(", ") },
        );
        const result = await behaviour.audit(args, context.globalArgs);
        // Names, statuses and counts only: no token field is logged.
        for (const c of result.collectives) {
          const props = {
            collective: c.collective,
            status: c.status,
            tokens: c.tokens.length,
            flags: c.flags.length,
          };
          const message =
            "{collective}: {status}, {tokens} tokens, {flags} flags";
          if (c.status === "listed") context.logger?.info(message, props);
          else context.logger?.warn(message, props);
        }
        const handle = await context.writeResource("audit", "audit", result);
        return { dataHandles: [handle] };
      },
    },
    latest: {
      description:
        "Answer from the last stored audit alone, starting nothing: all of " +
        "it, the unused and unexpected tokens, or the tokens expiring soon. " +
        "With no audit stored it answers with no lines.",
      arguments: LatestArgsSchema,
      execute: async (args: LatestArgs, context: MethodContext) => {
        context.logger?.info("Answering {view} from the stored audit", {
          view: args.view,
        });
        const raw = await context.readResource?.("audit") ?? null;
        const parsed = raw === null ? null : AuditSchema.safeParse(raw);
        const stored = parsed?.success ? parsed.data : null;
        const answer = behaviour.latest(args, stored);
        context.logger?.info("Answered {view} from {at}", {
          view: args.view,
          at: answer.auditedAt ?? "no stored audit",
        });
        const handle = await context.writeResource(
          "view",
          `latest-${args.view}`,
          answer,
        );
        return { dataHandles: [handle] };
      },
    },
  },
};
