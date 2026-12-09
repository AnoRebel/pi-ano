import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createGitStatusPoller, FILES_CAP, filesPanel, parseNumstat, parsePorcelain, readGitStatus, type GitSnapshot } from "../src/panels/files";

test("porcelain -z parses renames with their original path", () => {
  const files = parsePorcelain(" M src/a.ts\0R  new.ts\0old.ts\0?? notes/\0D  gone.ts\0");
  expect(files).toEqual([
    { index: " ", worktree: "M", path: "src/a.ts" },
    { index: "R", worktree: " ", path: "new.ts", origPath: "old.ts" },
    { index: "?", worktree: "?", path: "notes/" },
    { index: "D", worktree: " ", path: "gone.ts" },
  ]);
});

test("numstat -z reads counts, renames and binaries", () => {
  const stats = parseNumstat("3\t1\tsrc/a.ts\0" + "2\t0\t\0old.ts\0new.ts\0" + "-\t-\timg.png\0");
  expect(stats.get("src/a.ts")).toEqual({ added: 3, removed: 1, binary: false });
  expect(stats.get("new.ts")).toEqual({ added: 2, removed: 0, binary: false });
  expect(stats.get("img.png")?.binary).toBe(true);
});

test("the panel summarises, marks, fits paths and caps the list", () => {
  expect(filesPanel(undefined)).toMatchObject({ available: false, unavailableReason: "not a git repo" });
  expect(filesPanel({ files: [] }).summary).toBe("clean");
  const panel = filesPanel({ files: [
    { index: " ", worktree: "M", path: "packages/ui/src/panels/some-long-file-name.ts", added: 12, removed: 4 },
    { index: "?", worktree: "?", path: "new\x1b[31m.ts" },
  ] }, 30);
  expect(panel.summary).toBe("2 changed · +12 −4");
  expect(panel.lines?.[0]).toMatch(/^M …/);
  expect(panel.lines?.[0]).toEndWith("-file-name.ts +12 −4");
  expect(panel.lines?.[0]!.length).toBeLessThanOrEqual(30);
  expect(panel.lines?.[1]).toBe("? new?[31m.ts");
  expect(panel.details?.[0]).toContain("unstaged modified");
  const many = filesPanel({ files: Array.from({ length: FILES_CAP + 5 }, (_, i) => ({ index: "?", worktree: "?", path: `f${i}` })) });
  expect(many.lines).toHaveLength(FILES_CAP + 1);
  expect(many.lines?.at(-1)).toBe("… 5 more");
});

test("the poller debounces, runs one read at a time and reports only changes", async () => {
  let calls = 0;
  let changes = 0;
  let result: GitSnapshot = { files: [] };
  const poller = createGitStatusPoller(() => changes++, async () => {
    calls++;
    await new Promise((resolve) => setTimeout(resolve, 5));
    return result;
  }, 5);
  poller.start("/repo");
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect([calls, changes]).toEqual([1, 1]);
  poller.refresh();
  poller.refresh();
  poller.refresh();
  await new Promise((resolve) => setTimeout(resolve, 30));
  expect([calls, changes]).toEqual([2, 1]);
  result = { files: [{ index: "?", worktree: "?", path: "x" }] };
  poller.refresh();
  await new Promise((resolve) => setTimeout(resolve, 30));
  expect(changes).toBe(2);
  expect(poller.snapshot()?.files).toHaveLength(1);
  poller.stop();
});

test("readGitStatus reads a real repo and reports a non-repo as undefined", async () => {
  const dir = mkdtempSync(join(tmpdir(), "files-panel-"));
  try {
    expect(await readGitStatus(dir)).toBeUndefined();
    const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: dir, stdio: "ignore" });
    git("init", "-q");
    writeFileSync(join(dir, "a.txt"), "one\ntwo\n");
    git("add", ".");
    git("commit", "-qm", "init");
    writeFileSync(join(dir, "a.txt"), "one\nthree\nfour\n");
    writeFileSync(join(dir, "b.txt"), "new\n");
    const snapshot = await readGitStatus(dir);
    expect(snapshot?.files).toEqual([
      { index: " ", worktree: "M", path: "a.txt", added: 2, removed: 1, binary: false },
      { index: "?", worktree: "?", path: "b.txt" },
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
