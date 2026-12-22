import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, readdir, readFile, stat, symlink } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DefaultResourceLoader, loadSkillsFromDir, SettingsManager } from "@earendil-works/pi-coding-agent";
import { temp } from "./helpers.ts";

const repo = fileURLToPath(new URL("../", import.meta.url));
test("packed package is small, offers one skill and starter, and loads with host peers and shared only", { skip: process.platform === "win32", timeout: 60_000 }, async t => {
  const root = await temp(t);
  execFileSync("bun", ["pm", "pack", "--quiet", "--destination", root], { cwd: repo, encoding: "utf8" });
  const tarball = (await readdir(root)).find(file => file.endsWith(".tgz"));
  assert(tarball);
  const size = (await stat(path.join(root, tarball))).size;
  // 95 KB before detached runs, council, missions, schedules, fork, memory and web agents; ~160 KB with LSP checks, scripts and prompts; ~202 KB with /btw; ~245 KB with Fusion councils, attested runs and /goal (pi-subagents: ~11.6 MB).
  assert(size < 265000, `packed size ${size}`);
  const files = execFileSync("tar", ["-tzf", path.join(root, tarball)], { encoding: "utf8" }).split("\n").map(file => file.replace(/^package\//, ""));
  assert(!files.some(file => file.startsWith("node_modules/") || file.startsWith("src/") || file.startsWith("test/")));
  assert(files.includes("skills/subagents/template.md"), "the skill can refer to its template starter");
  execFileSync("tar", ["-xzf", path.join(root, tarball), "-C", root]);
  const packaged = path.join(root, "package");
  const manifest = JSON.parse(await readFile(path.join(packaged, "package.json"), "utf8"));
  assert.equal(manifest.name, "@anorebel/pi-ano-subagents");
  assert.deepEqual(Object.keys(manifest.dependencies ?? {}), ["@anorebel/pi-ano-shared"], "host peers plus the shared config helpers");
  assert.equal(manifest.pi.skills, undefined, "the skill is offered at runtime, only when the tool is ours");
  const skills = loadSkillsFromDir({ dir: path.join(packaged, "skills"), source: "package" }).skills;
  assert.deepEqual(skills.map(skill => skill.name), ["subagents"]);
  // No SDK is placed beside it: Pi must resolve host peers itself. Only its own dependency is installed.
  await mkdir(path.join(packaged, "node_modules", "@anorebel"), { recursive: true });
  await symlink(path.join(repo, "node_modules", "@anorebel", "pi-ano-shared"), path.join(packaged, "node_modules", "@anorebel", "pi-ano-shared"));
  await symlink(path.join(repo, "node_modules", "@earendil-works"), path.join(packaged, "node_modules", "@earendil-works"));
  const agentDir = path.join(root, "agent"), cwd = path.join(root, "workspace");
  await mkdir(agentDir); await mkdir(cwd);
  const loader = new DefaultResourceLoader({
    cwd, agentDir, settingsManager: SettingsManager.inMemory({}, { projectTrusted: true }),
    additionalExtensionPaths: (manifest.pi.extensions as string[]).map(entry => path.join(packaged, entry)),
    noExtensions: true, noSkills: true, noThemes: true, noPromptTemplates: true,
  });
  await loader.reload();
  const result = loader.getExtensions();
  assert.deepEqual(result.errors, [], JSON.stringify(result.errors));
  assert.equal(result.extensions.length, 1);
  assert.deepEqual([...result.extensions[0]!.tools.keys()], [], "the tool registers at session_start, after pi-subagents could be seen");
});
