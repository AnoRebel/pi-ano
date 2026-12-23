import { expect, test } from "bun:test";
import { instructions, mine, normalize } from "../../src/memory/mine";
import { tempStore } from "./helpers";

test("an instruction typed in two sessions becomes a provisional preference, without a model", () => {
  const t = tempStore();
  const say = (text: string, session: string, source = "user") => t.store.capture({ text, kind: "preference", source, session, cwd: t.project });
  say("Use pnpm, not npm, in this repo.", "s1");
  say("use pnpm, not npm, in this repo", "s2");
  say("Only said once in one session here", "s1");
  say("Only said once in one session here!", "s1");
  say("an agent cannot be mined as a preference", "s1", "agent");
  say("an agent cannot be mined as a preference", "s2", "agent");
  say("Run the tests and then reply DONE", "s1");
  say("Run the tests and then reply DONE", "s2");
  t.store.pruneBuffer("s1");
  expect(normalize("  Use  PNPM!! ")).toBe("use pnpm");
  const rows = instructions(t.store.corpus());
  expect(rows.map((r) => normalize(r.text))).toEqual(["use pnpm, not npm, in this repo"]);
  expect(mine(t.store, { dryRun: true }).added[0]).toContain("(would add)");
  expect(t.store.read().candidates).toHaveLength(0);
  const result = mine(t.store);
  expect(result.added).toHaveLength(1);
  const c = t.store.read().candidates[0]!;
  expect([c.kind, c.source, c.trust, c.project]).toEqual(["preference", "user", "observed", t.project]);
  expect(c.notes).toContain("2 sessions");
  expect(mine(t.store).skipped[0]).toContain("duplicate");
});
