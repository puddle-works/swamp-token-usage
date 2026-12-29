/**
 * AC12: the README shows an expected-token list with made-up names, each flag
 * and the setting it depends on, and says that revoking stays a manual step.
 *
 * @module
 */
import { assertEquals } from "jsr:@std/assert@1.0.19";
import { parse } from "jsr:@std/yaml@1.0.9";
import { GlobalArgsSchema } from "./swamp_token_usage.ts";

const README = Deno.readTextFileSync(
  new URL("../../README.md", import.meta.url),
);

Deno.test("AC12: the README's expected-token list parses, with made-up names only", () => {
  const block = README.match(/```yaml\n([\s\S]*?expectedTokens:[\s\S]*?)```/);
  assertEquals(block !== null, true, "a yaml block with expectedTokens");
  const yaml = parse(block![1]) as { globalArguments: Record<string, unknown> };
  const settings = GlobalArgsSchema.parse(yaml.globalArguments);
  assertEquals(settings.expectedTokens.length >= 2, true);
  for (const t of settings.expectedTokens) {
    assertEquals(t.name.startsWith("example-"), true, t.name);
  }
});

Deno.test("AC12: each flag is named with the setting it depends on", () => {
  const lines = README.split("\n");
  const flag = (name: string, setting: string) =>
    lines.some((l) =>
      l.includes(`**${name}**`) && l.includes(`\`${setting}\``)
    );
  assertEquals(flag("unexpected", "expectedTokens"), true, "unexpected");
  assertEquals(flag("missing", "expectedTokens"), true, "missing");
  assertEquals(
    flag("scope mismatch", "expectedTokens"),
    true,
    "scope mismatch",
  );
  assertEquals(flag("unused", "unusedDays"), true, "unused");
  assertEquals(flag("expiring", "expiringDays"), true, "expiring");
});

Deno.test("AC12: the README says revoking stays a manual step", () => {
  assertEquals(
    /Revoking a token stays a manual step/.test(README),
    true,
  );
});
