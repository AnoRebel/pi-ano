// Adapted from pi-slate (MIT, Gagan Devagiri)
import { execFile } from "node:child_process";
import type { PanelData } from "./stack.js";

export interface FileChange {
  /** Porcelain v1 XY: index and worktree status letters. */
  index: string;
  worktree: string;
  path: string;
  origPath?: string;
  added?: number;
  removed?: number;
  binary?: boolean;
}

/** Undefined when the cwd is not a git work tree (or git is missing). */
export type GitSnapshot = { files: FileChange[] } | undefined;

export const FILES_CAP = 200;
const TIMEOUT_MS = 3000;
const MAX_BUFFER = 1024 * 1024;

/** Paths are data: control characters never reach the terminal. */
const clean = (text: string): string => text.replace(/\p{Cc}/gu, "?");

export function parsePorcelain(output: string): FileChange[] {
  const parts = output.split("\0");
  const files: FileChange[] = [];
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]!;
    if (part.length < 4) continue;
    const index = part[0]!;
    const worktree = part[1]!;
    const path = part.slice(3);
    // renames and copies carry the original path as the next NUL field
    if ("RC".includes(index) || "RC".includes(worktree)) {
      const origPath = parts[i + 1];
      i += 1;
      if (origPath) {
        files.push({ index, worktree, path, origPath });
        continue;
      }
    }
    files.push({ index, worktree, path });
  }
  return files;
}

/** `git diff --numstat -z`: `a\tr\tpath\0`, or `a\tr\t\0old\0new\0` for a rename; binary files show `-`. */
export function parseNumstat(output: string): Map<string, { added: number; removed: number; binary: boolean }> {
  const stats = new Map<string, { added: number; removed: number; binary: boolean }>();
  const parts = output.split("\0");
  for (let i = 0; i < parts.length; i++) {
    const match = /^(-|\d+)\t(-|\d+)\t(.*)$/s.exec(parts[i]!);
    if (!match) continue;
    let path = match[3]!;
    if (!path) {
      path = parts[i + 2] ?? "";
      i += 2;
    }
    const binary = match[1] === "-";
    if (path) stats.set(path, { added: binary ? 0 : Number(match[1]), removed: binary ? 0 : Number(match[2]), binary });
  }
  return stats;
}

const KIND: Record<string, string> = { M: "modified", A: "added", D: "deleted", R: "renamed", C: "copied", U: "conflict", T: "type changed", "?": "untracked" };

/** One letter per file: N new/untracked, U conflict, R, C, D, else M. */
export function fileMark(change: FileChange): string {
  const { index, worktree } = change;
  if (index === "?") return "?";
  if (index === "U" || worktree === "U" || (index === "A" && worktree === "A") || (index === "D" && worktree === "D")) return "U";
  if (index === "R" || worktree === "R") return "R";
  if (index === "C" || worktree === "C") return "C";
  if (index === "D" || worktree === "D") return "D";
  if (index === "A") return "A";
  return "M";
}

const label = (change: FileChange): string => clean(change.origPath ? `${change.origPath} → ${change.path}` : change.path);
const stat = (change: FileChange): string =>
  change.binary ? "bin" : change.added || change.removed ? `+${change.added ?? 0} −${change.removed ?? 0}` : "";

/** Keeps the end of a path (the file name) when it has to be cut. */
function tail(text: string, width: number): string {
  if (text.length <= width) return text;
  return width <= 1 ? "…".slice(0, width) : `…${text.slice(text.length - width + 1)}`;
}

/** FILES panel data. `width` is the body width; lines fit it so long paths do not wrap. */
export function filesPanel(snapshot: GitSnapshot, width = 4096): PanelData {
  if (!snapshot) return { summary: "-", available: false, unavailableReason: "not a git repo" };
  const { files } = snapshot;
  if (files.length === 0) return { summary: "clean", lines: ["no changes"] };
  let added = 0;
  let removed = 0;
  for (const file of files) {
    added += file.added ?? 0;
    removed += file.removed ?? 0;
  }
  const shown = files.slice(0, FILES_CAP);
  const lines = shown.map((file) => {
    const right = stat(file);
    const room = Math.max(1, width - 2 - (right ? right.length + 1 : 0));
    return `${fileMark(file)} ${tail(label(file), room)}${right ? ` ${right}` : ""}`;
  });
  const details = shown.map((file) => {
    const where = file.index === "?" ? "" : [file.index !== " " ? `staged ${KIND[file.index] ?? file.index}` : "", file.worktree !== " " ? `unstaged ${KIND[file.worktree] ?? file.worktree}` : ""].filter(Boolean).join(", ");
    return [label(file), "", `status: ${file.index === "?" ? "untracked" : where}`, file.binary ? "binary file" : file.added !== undefined ? `+${file.added} −${file.removed ?? 0} lines against HEAD` : ""]
      .filter((line, index) => index < 2 || line).join("\n");
  });
  if (files.length > FILES_CAP) {
    lines.push(`… ${files.length - FILES_CAP} more`);
    details.push(`${files.length - FILES_CAP} more changed files; run git status for the full list.`);
  }
  return { summary: `${files.length} changed${added || removed ? ` · +${added} −${removed}` : ""}`, lines, details };
}

/** Runs git with an args array (no shell); resolves stdout, or rejects with the exit code. */
function git(cwd: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile("git", ["--no-optional-locks", "--no-pager", "-c", "core.fsmonitor=false", "-c", "core.quotepath=false", ...args], {
      cwd, encoding: "utf8", timeout: TIMEOUT_MS, maxBuffer: MAX_BUFFER, windowsHide: true,
    }, (error, stdout) => {
      if (!error) return resolve(stdout);
      // past the buffer: keep the complete entries, drop the cut one
      if ((error as NodeJS.ErrnoException).code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") return resolve(stdout.slice(0, stdout.lastIndexOf("\0") + 1));
      reject(error);
    });
  });
}

/** One status read: porcelain v1 plus numstat against HEAD (absent in a repo with no commits). */
export async function readGitStatus(cwd: string): Promise<GitSnapshot> {
  let porcelain: string;
  try {
    porcelain = await git(cwd, ["status", "--porcelain=v1", "-z", "--untracked-files=normal"]);
  } catch (error) {
    // 128: not a work tree; ENOENT: no git. Timeouts reject so the caller keeps the last snapshot.
    const code = (error as { code?: unknown; killed?: boolean }).code;
    if (code === 128 || code === "ENOENT") return undefined;
    throw error;
  }
  const files = parsePorcelain(porcelain);
  if (files.some((file) => file.index !== "?")) {
    const stats = parseNumstat(await git(cwd, ["diff", "--numstat", "-z", "--no-color", "--no-ext-diff", "--no-textconv", "--no-relative", "HEAD"]).catch(() => ""));
    for (const file of files) Object.assign(file, stats.get(file.path));
  }
  return { files };
}

/**
 * Debounced, single-flight status reads off the render path. `changed` fires only
 * when the snapshot differs; timeouts and errors keep the last snapshot.
 */
export function createGitStatusPoller(onChange: () => void, read: (cwd: string) => Promise<GitSnapshot> = readGitStatus, delayMs = 250) {
  let cwd: string | undefined;
  let snapshot: GitSnapshot;
  let key = "";
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running = false;
  let queued = false;

  const pull = async (): Promise<void> => {
    if (running) {
      queued = true;
      return;
    }
    running = true;
    try {
      do {
        queued = false;
        const at = cwd;
        if (!at) return;
        try {
          const next = await read(at);
          if (cwd !== at) continue;
          const nextKey = next ? JSON.stringify(next.files) : "none";
          if (nextKey === key) continue;
          key = nextKey;
          snapshot = next;
          onChange();
        } catch {
          // keep the last snapshot
        }
      } while (queued);
    } finally {
      running = false;
    }
  };

  return {
    snapshot: (): GitSnapshot => snapshot,
    /** Starts (or moves) polling to `cwd` and reads at once. */
    start(next: string): void {
      if (cwd !== next) {
        snapshot = undefined;
        key = "";
      }
      cwd = next;
      void pull();
    },
    /** Schedules a read; bursts collapse into one. */
    refresh(): void {
      if (!cwd) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = undefined;
        void pull();
      }, delayMs);
      (timer as { unref?: () => void }).unref?.();
    },
    stop(): void {
      cwd = undefined;
      if (timer) clearTimeout(timer);
      timer = undefined;
    },
  };
}
