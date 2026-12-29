/**
 * The answer lines: the audit's own, and the two views answered from a stored
 * audit. Every answer names the collectives that could not be listed straight
 * after its first line, so the recipe engine's cut after 20 lines never hides
 * them, and none says "No …" when no collective was listed.
 *
 * @module
 */
import type { AuditCore, Flag } from "./audit.ts";
import { byText, type Kind, KINDS } from "./kinds.ts";

/** What `latest` can answer: the whole audit, or one of two views. */
export const VIEWS = ["all", "unused-unexpected", "expiring"] as const;
/** One of the views. */
export type View = typeof VIEWS[number];

/** How each kind of flag is written. */
const LABEL: Record<Kind, string> = {
  unexpected: "unexpected",
  missing: "missing",
  scopeMismatch: "scope mismatch",
  unused: "unused",
  expiring: "expiring",
};

/** An ISO time as the answers show it: `2026-12-29 12:00 UTC`. */
export function stamp(iso: string): string {
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;
}

const byNameThenKind = (a: Flag, b: Flag) =>
  byText(a.token, b.token) ||
  KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind);

const NONE_LISTED = "No collective could be listed.";

/** One line per collective that could not be listed. */
const unreadLines = (audit: AuditCore) =>
  audit.unread.map((u) => `${u.collective}: ${u.reason}`);

/** The audit's answer: unread collectives, then each listed one with its flags. */
export function auditLines(audit: AuditCore): string[] {
  const lines = unreadLines(audit);
  for (const c of audit.collectives) {
    if (c.status !== "listed" || !c.counts) continue;
    lines.push(
      `${c.collective} tokens at ${
        stamp(audit.auditedAt)
      }: ${c.counts.active} active, ${c.counts.closed} closed. Flags: ${c.flags.length}.`,
    );
    for (const f of [...c.flags].sort(byNameThenKind)) {
      lines.push(
        `- ${f.token}: ${LABEL[f.kind]}${f.detail ? ` (${f.detail})` : ""}`,
      );
    }
  }
  if (!audit.collectives.some((c) => c.status === "listed")) {
    lines.push(NONE_LISTED);
  }
  return lines;
}

/** Every flag of one kind, with the name it is shown by. */
function flagsOf(audit: AuditCore, kind: Kind) {
  const several = audit.collectives.length > 1;
  return audit.collectives.flatMap((c) =>
    c.flags.filter((f) => f.kind === kind).map((f) => ({
      ...f,
      shown: several ? `${c.collective}/${f.token}` : f.token,
    }))
  );
}

/** One view of a stored audit, one line an item. */
export function viewLines(audit: AuditCore, view: View): string[] {
  if (view === "all") return auditLines(audit);
  const at = stamp(audit.auditedAt);
  const listed = audit.collectives.some((c) => c.status === "listed");
  const byName = (a: { shown: string }, b: { shown: string }) =>
    byText(a.shown, b.shown);
  if (view === "unused-unexpected") {
    const unused = flagsOf(audit, "unused").sort(byName);
    const unexpected = flagsOf(audit, "unexpected").sort(byName);
    const lines = [`From the audit at ${at}:`, ...unreadLines(audit)];
    lines.push(...unused.map((f) => `- ${f.shown}: unused (${f.detail})`));
    lines.push(...unexpected.map((f) => `- ${f.shown}: unexpected`));
    if (!listed) return [...lines, NONE_LISTED];
    if (unused.length === 0) lines.push("No unused tokens.");
    if (unexpected.length === 0) lines.push("No unexpected tokens.");
    return lines;
  }
  const days = audit.settings.expiringDays;
  const expiring = flagsOf(audit, "expiring").sort((a, b) =>
    byText(a.detail, b.detail) || byName(a, b)
  );
  const lines = [
    `Expiring within ${days} days, from the audit at ${at}:`,
    ...unreadLines(audit),
    ...expiring.map((f) => `- ${f.shown}: ${f.detail}`),
  ];
  if (!listed) return [...lines, NONE_LISTED];
  if (expiring.length === 0) {
    lines.push(`No tokens expire within ${days} days.`);
  }
  return lines;
}
