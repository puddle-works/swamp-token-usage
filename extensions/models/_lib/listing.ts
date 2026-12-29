/**
 * Reading swamp's own token listing, `swamp auth token list --collective C
 * --json`, the one command this extension runs.
 *
 * Each token is copied field by field, so its key prefix, its id and any field
 * swamp adds later never leave this module. A listing that fails gets a fixed
 * reason: swamp writes its error as JSON on standard error, which is read only
 * to tell the three kinds of failure apart and is never kept, since it could
 * echo anything.
 *
 * @module
 */
import { byText } from "./kinds.ts";

/** A collective's name without its @: what swamp's --collective takes. */
export const SLUG = /^[a-z0-9][a-z0-9_-]{0,63}$/;

/** What a run of swamp gives back. */
export interface SwampReply {
  /** The exit code; -1 when it was stopped or did not start. */
  code: number;
  /** Standard output: the listing. */
  stdout: string;
  /** Standard error: where swamp writes a failure, read only to classify it. */
  stderr?: string;
}

/** Runs swamp with these arguments. Tests give a fake. */
export type RunSwamp = (args: string[]) => Promise<SwampReply>;

/** One token as it is kept: the spec's fields and nothing else. */
export interface Token {
  /** The token's name. */
  name: string;
  /** active, expired or revoked, as swamp reports it. */
  status: string;
  /** Whether swamp says it is enabled. */
  enabled: boolean;
  /** Its scopes, sorted. */
  scopes: string[];
  /** When it was created (ISO). */
  created: string;
  /** When it expires (ISO), or null when it doesn't. */
  expires: string | null;
  /** When it was last used (ISO), or null when never. */
  lastUsed: string | null;
  /** Its fingerprint. */
  fingerprint: string;
  /** The name of the token that minted it, `a token not in this listing`, or null. */
  mintedBy: string | null;
  /** Expired or revoked. */
  closed: boolean;
}

/** Why a listing failed. */
export type Unread = "no-sign-in" | "no-access" | "failed";

/** The fixed reason given for each way a listing fails. */
export const REASONS: Record<Unread, string> = {
  "no-sign-in": "No swamp sign-in on this computer.",
  "no-access":
    "This sign-in can't list its tokens (the collective was not found, or the sign-in is not one of its owners or admins).",
  failed: "swamp could not list its tokens.",
};

/** One collective's listing: its tokens, or why there are none. */
export type Listing =
  | { status: "listed"; tokens: Token[] }
  | { status: Unread; reason: string };

/** Shown as the minter of a token whose minting token isn't listed. */
export const NOT_LISTED = "a token not in this listing";

/**
 * The collectives to audit, from the `collectives` input: comma-separated,
 * each with or without its @, trimmed and de-duplicated. Anything that isn't
 * a collective's name is refused, so nothing else ever reaches swamp.
 */
export function parseCollectives(text: string): string[] {
  const out: string[] = [];
  const parts = text.split(",").map((p) => p.trim()).filter((p) => p !== "");
  if (parts.length === 0) {
    throw new Error(
      "collectives: name at least one collective, such as @puddleworks",
    );
  }
  for (const part of parts) {
    const slug = part.startsWith("@") ? part.slice(1) : part;
    if (!SLUG.test(slug)) {
      throw new Error(
        `collectives: entry ${
          out.length + 1
        } is not a collective name (lower-case letters, digits, - and _, such as @puddleworks)`,
      );
    }
    if (!out.includes(`@${slug}`)) out.push(`@${slug}`);
  }
  return out;
}

/** The arguments of the one command run: the token listing of one collective. */
export function listArgs(collective: string): string[] {
  const slug = collective.replace(/^@/, "");
  if (!SLUG.test(slug)) throw new Error("not a collective name");
  return ["auth", "token", "list", "--collective", slug, "--json"];
}

type Raw = Record<string, unknown>;
const isObj = (v: unknown): v is Raw =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): v is string => typeof v === "string";
const strOrNull = (v: unknown): v is string | null => v === null || str(v);

/** Whether one listed token has every field the spec needs, of the right type. */
function wellFormed(t: unknown): t is Raw {
  return isObj(t) && str(t.id) && str(t.name) && str(t.status) &&
    typeof t.enabled === "boolean" && Array.isArray(t.scopes) &&
    t.scopes.every(str) && str(t.createdAt) && strOrNull(t.expiresAt) &&
    strOrNull(t.lastUsedAt) && str(t.fingerprint) &&
    strOrNull(t.mintedByTokenId ?? null);
}

/** A JSON object in the text: all of it, or from its first `{` to its last `}`. */
function jsonIn(text: string): Raw | null {
  const from = text.indexOf("{");
  const to = text.lastIndexOf("}");
  const tries = [text, from >= 0 && to > from ? text.slice(from, to + 1) : ""];
  for (const t of tries) {
    try {
      const body: unknown = JSON.parse(t);
      if (isObj(body)) return body;
    } catch {
      // Not JSON: try the next.
    }
  }
  return null;
}

/**
 * swamp's JSON error, from standard error or else standard output, even
 * with a notice line before or after it.
 */
function errorBody(reply: SwampReply): Raw | null {
  return jsonIn(reply.stderr ?? "") ?? jsonIn(reply.stdout);
}

/** Which way a failed listing failed, from swamp's JSON error alone. */
function unreadKind(reply: SwampReply): Unread {
  const body = errorBody(reply);
  if (!body) return "failed";
  const reason = isObj(body.reason) ? body.reason.kind : undefined;
  if (body.code === "auth_gate_blocked" || reason === "no_credential") {
    return "no-sign-in";
  }
  const error = str(body.error) ? body.error : "";
  if (/do not have permission|not found/i.test(error)) return "no-access";
  return "failed";
}

const unread = (status: Unread): Listing => ({
  status,
  reason: REASONS[status],
});

/** List one collective's tokens, keeping only the spec's fields. */
export async function listCollective(
  collective: string,
  runSwamp: RunSwamp,
): Promise<Listing> {
  const args = listArgs(collective);
  let reply: SwampReply;
  try {
    reply = await runSwamp(args);
  } catch {
    return unread("failed");
  }
  if (reply.code !== 0) return unread(unreadKind(reply));
  let body: unknown;
  try {
    body = JSON.parse(reply.stdout);
  } catch {
    return unread("failed");
  }
  if (!Array.isArray(body) || !body.every(wellFormed)) return unread("failed");
  const raw = body as Raw[];
  const names = new Map(raw.map((t) => [t.id as string, t.name as string]));
  const tokens = raw.map((t): Token => {
    const minter = (t.mintedByTokenId ?? null) as string | null;
    return {
      name: t.name as string,
      status: t.status as string,
      enabled: t.enabled as boolean,
      scopes: [...(t.scopes as string[])].sort(byText),
      created: t.createdAt as string,
      expires: t.expiresAt as string | null,
      lastUsed: t.lastUsedAt as string | null,
      fingerprint: t.fingerprint as string,
      mintedBy: minter === null ? null : names.get(minter) ?? NOT_LISTED,
      closed: t.status !== "active",
    };
  });
  return { status: "listed", tokens };
}
