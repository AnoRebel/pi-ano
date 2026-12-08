import { randomUUID } from "node:crypto";
import { mkdir, rm, stat } from "node:fs/promises";
import path from "node:path";
import { git } from "./workspace.ts";
import type { WorktreeInfo } from "./types.ts";

const SLOW = 120_000;
const MAX_DIFF = 24000;

/** Plans a worktree for an edit task: a fresh directory outside the repository on its own branch from HEAD. Nothing is created yet. */
export async function planWorktree(root: string, repo: string, signal?: AbortSignal): Promise<WorktreeInfo> {
  const base = (await git(repo, ["rev-parse", "--verify", "HEAD"], signal).catch(() => "")).trim();
  if (!/^[0-9a-f]{40,64}$/.test(base)) throw new Error(`worktree needs a Git repository with a commit: ${repo}`);
  const key = randomUUID().slice(0, 8);
  return { path: path.join(root, "worktrees", key), branch: `pi-subagent/${key}`, base, repo };
}

/** Creates the planned worktree; an existing directory (a resumed run) is reused. */
export async function createWorktree(info: WorktreeInfo, signal?: AbortSignal): Promise<void> {
  if (await stat(info.path).then(entry => entry.isDirectory(), () => false)) return;
  await mkdir(path.dirname(info.path), { recursive: true, mode: 0o700 });
  await git(info.repo, ["worktree", "add", "-b", info.branch, info.path, info.base], signal, SLOW);
}

/** Commits whatever the sub-agent left uncommitted so the branch holds all of its work. */
async function commitPending(info: WorktreeInfo, label: string): Promise<void> {
  if (!(await git(info.path, ["status", "--porcelain"])).trim()) return;
  await git(info.path, ["add", "-A"]);
  await git(info.path, ["-c", "user.name=pi-subagent", "-c", "user.email=pi-subagent@localhost", "commit", "--no-verify", "-q", "-m", `pi-subagent: ${label}`]);
}

export interface MergeResult { message: string; stat?: string; diff?: string; truncated?: true }

/**
 * diff shows the branch against its base; apply squashes it into the original checkout as staged,
 * uncommitted changes (the checkout must be clean) and removes the worktree; discard removes both.
 */
export async function mergeWorktree(info: WorktreeInfo, op: "diff" | "apply" | "discard", label: string): Promise<MergeResult> {
  if (info.merged) throw new Error(`Worktree already ${info.merged}`);
  const exists = await stat(info.path).then(entry => entry.isDirectory(), () => false);
  if (exists && op !== "discard") await commitPending(info, label);
  if (op === "diff") {
    const range = [info.base, info.branch];
    const summary = (await git(info.repo, ["diff", "--no-color", "--no-ext-diff", "--stat", ...range])).trim();
    const full = await git(info.repo, ["diff", "--no-color", "--no-ext-diff", "--no-textconv", ...range]);
    return { message: summary ? `Branch ${info.branch} against its base` : "No changes", stat: summary,
      ...(full ? { diff: full.slice(0, MAX_DIFF) } : {}), ...(full.length > MAX_DIFF ? { truncated: true as const } : {}) };
  }
  if (op === "apply") {
    if ((await git(info.repo, ["status", "--porcelain", "--untracked-files=no"])).trim()) {
      throw new Error(`Commit or stash the changes in ${info.repo} first; apply needs a clean checkout`);
    }
    try { await git(info.repo, ["merge", "--squash", "--no-commit", info.branch], undefined, SLOW); }
    catch (error) {
      // The checkout was clean, so resetting only drops this merge's partial result.
      await git(info.repo, ["reset", "--hard", "-q", "HEAD"]).catch(() => {});
      throw new Error(`Squash merge of ${info.branch} failed and was rolled back; resolve by hand (git merge ${info.branch}) or discard: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  await removeWorktree(info);
  return { message: op === "apply" ? `Staged ${info.branch} in ${info.repo} (not committed); worktree and branch removed` : `Removed worktree and branch ${info.branch}` };
}

export async function removeWorktree(info: WorktreeInfo): Promise<void> {
  await git(info.repo, ["worktree", "remove", "--force", info.path], undefined, SLOW).catch(async () => {
    await rm(info.path, { recursive: true, force: true });
    await git(info.repo, ["worktree", "prune"]).catch(() => {});
  });
  await git(info.repo, ["branch", "-D", info.branch]).catch(() => {});
}

