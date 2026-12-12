import { expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { installedSkills, skillPaths } from "../src/index.ts";

const skill = (root: string, dir: string, name: string) => {
  mkdirSync(path.join(root, dir), { recursive: true });
  writeFileSync(path.join(root, dir, "SKILL.md"), `---\nname: ${name}\ndescription: d\n---\nname: not-this\n`);
  return path.join(root, dir, "SKILL.md");
};

test("skills excluded from the session are still found in the skill folders, loaded ones win", () => {
  const a = mkdtempSync(path.join(tmpdir(), "sk-a-")), b = mkdtempSync(path.join(tmpdir(), "sk-b-"));
  const polish = skill(a, "polish", "polish"), shadowed = skill(b, "x", "polish"), audit = skill(b, "_pack__audit", "audit");
  mkdirSync(path.join(b, "broken"));
  writeFileSync(path.join(b, "broken", "SKILL.md"), "no frontmatter\nname: broken\n");
  expect([...installedSkills([a, b])]).toEqual([["polish", polish], ["audit", audit]]);
  expect(shadowed).not.toBe(polish);
  const pi = { getCommands: () => [{ name: "skill:audit", source: "skill", sourceInfo: { path: "/loaded/audit/SKILL.md" } }] } as any;
  const paths = skillPaths(pi, [a, b]);
  expect(paths.get("audit")).toBe("/loaded/audit/SKILL.md");
  expect(paths.get("polish")).toBe(polish);
  expect(paths.has("broken")).toBe(false);
});
