import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { createWorktree, mergeWorktree, planWorktree, removeWorktree } from "../src/worktree.ts";
import { temp } from "./helpers.ts";

const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=test", "-c", "user.email=test@localhost", ...args], { cwd, encoding: "utf8" });
async function repo(t: Parameters<typeof temp>[0]) {
  const root = await temp(t);
  const dir = path.join(root, "repo");
  execFileSync("git", ["init", "-q", "-b", "main", dir]);
  await writeFile(path.join(dir, "a.txt"), "one\n");
  git(dir, "add", "-A"); git(dir, "commit", "-q", "-m", "init");
  return { root, dir };
}
const exists = (file: string) => stat(file).then(() => true, () => false);

test("an edit task's worktree is its own branch; diff shows its work; apply squashes it into a clean checkout", async t => {
  const { root, dir } = await repo(t);
  const info = await planWorktree(path.join(root, "state"), dir);
  assert.match(info.branch, /^pi-subagent\/[0-9a-f]{8}$/);
  assert(!(await exists(info.path)), "planning creates nothing");
  await createWorktree(info);
  await createWorktree(info); // A resumed run reuses it.
  await writeFile(path.join(info.path, "a.txt"), "two\n");
  await writeFile(path.join(info.path, "b.txt"), "new\n");
  const diff = await mergeWorktree(info, "diff", "worker: change a");
  assert.match(diff.stat!, /a.txt/);
  assert.match(diff.diff!, /\+two/);
  assert.equal(await readFile(path.join(dir, "a.txt"), "utf8"), "one\n", "diff changes nothing in the checkout");
  await writeFile(path.join(dir, "a.txt"), "dirty\n");
  await assert.rejects(mergeWorktree(info, "apply", "worker"), /clean|uncommitted/i);
  git(dir, "checkout", "--", "a.txt");
  const applied = await mergeWorktree(info, "apply", "worker: change a");
  assert.match(applied.message, /staged|applied|squash/i);
  assert.equal(await readFile(path.join(dir, "a.txt"), "utf8"), "two\n");
  assert.equal(await readFile(path.join(dir, "b.txt"), "utf8"), "new\n");
  await removeWorktree(info);
  assert(!(await exists(info.path)));
  assert.equal(git(dir, "branch", "--list", info.branch).trim(), "", "the branch goes with it");
});

test("discard removes the worktree and its branch; a repository without commits is refused", async t => {
  const { root, dir } = await repo(t);
  const info = await planWorktree(path.join(root, "state"), dir);
  await createWorktree(info);
  await writeFile(path.join(info.path, "a.txt"), "throwaway\n");
  await mergeWorktree(info, "discard", "worker");
  await removeWorktree(info);
  assert.equal(await readFile(path.join(dir, "a.txt"), "utf8"), "one\n");
  const empty = path.join(root, "empty");
  execFileSync("git", ["init", "-q", empty]);
  await assert.rejects(planWorktree(path.join(root, "state"), empty), /with a commit/);
});
