import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseConfig } from "../src/config.ts";
import { childSkills, loadTemplates, parseTemplate, resolveRole, skillListing } from "../src/templates.ts";
import { temp } from "./helpers.ts";

test("built-in agents prefer installed skill packs; designer is built in", async t => {
  const root = await temp(t);
  const { templates } = await loadTemplates(path.join(root, "agent"), root, false, { builtin: true });
  assert.deepEqual(templates.get("planner")!.preferredSkills, ["writing-plans", "brainstorming"]);
  assert.deepEqual(templates.get("worker")!.preferredSkills, ["test-driven-development", "verification-before-completion", "systematic-debugging"]);
  assert.deepEqual(templates.get("reviewer")!.preferredSkills, ["requesting-code-review", "verification-before-completion"]);
  const designer = templates.get("designer")!;
  assert.equal(designer.mode, "inspect", "read-only unless the task asks for edit mode");
  assert(designer.preferredSkills!.includes("critique") && designer.preferredSkills!.includes("design-taste-frontend"));
  assert.equal(templates.get("scout")!.preferredSkills, undefined);
  assert.equal(resolveRole({ task: "polish the header", template: "designer", mode: "edit" }, templates).mode, "edit");
});

test("preferred skills are soft; listed skills are required; a profile's skills replace both", () => {
  const profile = parseTemplate("---\nname: w\ndescription: d\nmode: edit\nskills: [must]\npreferredSkills: [tdd, missing]\n---\nBody\n", "/t/w.md");
  assert.deepEqual(profile.preferredSkills, ["tdd", "missing"]);
  assert.throws(() => parseTemplate("---\nname: w\ndescription: d\nmode: edit\npreferredSkills: [./x]\n---\nB\n", "/t/w.md"), /name/);
  const known = new Map([["must", "/s/must/SKILL.md"], ["tdd", "/s/tdd/SKILL.md"]]);
  const exists = (file: string) => file.startsWith("/s/");
  const role = resolveRole({ task: "x", template: "w" }, new Map([["w", profile]]));
  assert.deepEqual(childSkills(role, known, exists), ["/s/must/SKILL.md", "/s/tdd/SKILL.md"], "missing preferred skills are skipped silently");
  assert.throws(() => childSkills({ ...role, skills: ["gone"] }, known, exists), /skill 'gone' not found/);
  const config = parseConfig({ agents: { w: { skills: ["tdd"] } } });
  assert.deepEqual(config.agents.w!.skills, ["tdd"]);
  const overridden = resolveRole({ task: "x", template: "w" }, new Map([["w", profile]]), new Map(), undefined, config.agents);
  assert.deepEqual(childSkills(overridden, known, exists), ["/s/tdd/SKILL.md"]);
  const none = resolveRole({ task: "x", template: "w" }, new Map([["w", profile]]), new Map(), undefined, parseConfig({ agents: { w: { skills: [] } } }).agents);
  assert.deepEqual(childSkills(none, known, exists), [], "skills: [] turns preferred skills off");
  assert.throws(() => parseConfig({ agents: { w: { skills: ["Bad Name"] } } }));
});

test("skill listing: found and missing preferred skills with the listing's token cost", async t => {
  const root = await temp(t);
  const file = path.join(root, "tdd", "SKILL.md");
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, "---\nname: tdd\ndescription: Use when implementing any feature, before writing code\n---\nA long body that is never inlined. ".repeat(50));
  const listing = skillListing(["tdd", "missing"], new Map([["tdd", file]]));
  assert.deepEqual(listing.found, ["tdd"]);
  assert.deepEqual(listing.missing, ["missing"]);
  assert(listing.tokens > 30 && listing.tokens < 160, `listing ≈ ${listing.tokens} tokens: Pi's header plus name, description and location only`);
});
