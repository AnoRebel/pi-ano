import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseConfig } from "../src/config.ts";
import { lspReport, lspServers, withDiagnostics, type LensLookup } from "../src/lsp.ts";
import type { SubAgent } from "../src/types.ts";
import { temp } from "./helpers.ts";

const FAKE = fileURLToPath(new URL("./fixtures/fake-lsp.ts", import.meta.url));
const fake = (extra: Record<string, unknown> = {}) =>
  parseConfig({ lsp: { timeoutMs: 4000, servers: { typescript: [process.execPath, FAKE], python: false, go: false, rust: false }, ...extra } }).lsp;

async function repo(t: Parameters<typeof temp>[0]) {
  const root = await temp(t);
  const run = (...args: string[]) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8" }).trim();
  run("init", "-q");
  run("config", "user.email", "t@example.com");
  run("config", "user.name", "t");
  await writeFile(path.join(root, "old.ts"), "const fine = 1; // BAD but unchanged\n");
  await writeFile(path.join(root, "a.ts"), "export const a = 1;\n");
  run("add", ".");
  run("commit", "-qm", "base");
  return { root, head: run("rev-parse", "HEAD") };
}

test("lsp settings: defaults, per-language commands, off switches and bounds", () => {
  assert.deepEqual(parseConfig(undefined).lsp, { enabled: true, timeoutMs: 5000, maxFiles: 20, maxDiagnostics: 50, servers: {} });
  const tuned = parseConfig({ lsp: { enabled: false, timeoutMs: 1000, maxFiles: 3, maxDiagnostics: 0, servers: { python: ["basedpyright-langserver", "--stdio"], go: false } } }).lsp;
  assert.deepEqual(tuned, { enabled: false, timeoutMs: 1000, maxFiles: 3, maxDiagnostics: 0, servers: { python: ["basedpyright-langserver", "--stdio"], go: false } });
  for (const lsp of [{ timeoutMs: 10 }, { timeoutMs: 600_001 }, { maxFiles: 0 }, { servers: { cobol: ["x"] } }, { servers: { go: [] } }, { servers: { go: "gopls" } }, { unknown: 1 }, { enabled: "yes" }]) {
    assert.throws(() => parseConfig({ lsp }), JSON.stringify(lsp));
  }
});

test("an edit run's changed files get language-server diagnostics; unchanged files are not checked", async t => {
  const { root, head } = await repo(t);
  await writeFile(path.join(root, "a.ts"), "export const a = 1;\nconst x = BAD;\nconst y = WARN;\n");
  await writeFile(path.join(root, "new.ts"), "export const ok = 2;\n");
  await writeFile(path.join(root, "notes.md"), "BAD prose is not checked\n");
  const report = await lspReport(root, head, fake());
  assert.match(report, /^## LSP diagnostics/);
  assert.match(report, /a\.ts:2:11 error F1 fake: bad thing here/);
  assert.match(report, /a\.ts:3:11 warning F2 fake: suspicious thing/);
  assert.match(report, /1 error, 1 warning in 2 changed files/);
  assert.doesNotMatch(report, /old\.ts|notes\.md/);
});

test("clean changes say so; nothing changed or no baseline says nothing", async t => {
  const { root, head } = await repo(t);
  assert.equal(await lspReport(root, head, fake()), "", "no changed files");
  assert.equal(await lspReport(root, undefined, fake()), "", "no Git baseline");
  await writeFile(path.join(root, "a.ts"), "export const a = 2;\n");
  assert.match(await lspReport(root, head, fake()), /No errors or warnings in 1 changed file/);
  assert.equal(await lspReport(root, head, { ...fake(), enabled: false }), "", "off");
});

test("a server that asks for configuration is answered; output is capped", async t => {
  const { root, head } = await repo(t);
  await writeFile(path.join(root, "a.ts"), Array.from({ length: 30 }, (_, i) => `const v${i} = BAD;`).join("\n"));
  const previous = process.env.FAKE_LSP;
  process.env.FAKE_LSP = "config";
  t.after(() => { if (previous === undefined) delete process.env.FAKE_LSP; else process.env.FAKE_LSP = previous; });
  const report = await lspReport(root, head, fake({ maxDiagnostics: 5 }));
  assert.equal(report.match(/error F1/g)?.length, 5);
  assert.match(report, /30 errors in 1 changed file/);
  assert.match(report, /25 more not shown/);
});

test("a missing server is skipped quietly; a hung one times out and is killed", async t => {
  const { root, head } = await repo(t);
  await writeFile(path.join(root, "a.ts"), "const x = BAD;\n");
  assert.equal(await lspReport(root, head, fake({ servers: { typescript: ["/nonexistent/lsp-server"] } })), "");
  const log = path.join(root, "server.log");
  const before = { mode: process.env.FAKE_LSP, log: process.env.FAKE_LSP_LOG };
  process.env.FAKE_LSP = "hang"; process.env.FAKE_LSP_LOG = log;
  t.after(() => {
    if (before.mode === undefined) delete process.env.FAKE_LSP; else process.env.FAKE_LSP = before.mode;
    if (before.log === undefined) delete process.env.FAKE_LSP_LOG; else process.env.FAKE_LSP_LOG = before.log;
  });
  const started = Date.now();
  const report = await lspReport(root, head, fake({ timeoutMs: 800 }));
  assert(Date.now() - started < 3000, "bounded by the timeout");
  assert.match(report, /timed out after 800 ms/);
  const pid = Number(/start (\d+)/.exec(readFileSync(log, "utf8"))![1]);
  await new Promise(resolve => setTimeout(resolve, 300));
  assert.throws(() => process.kill(pid, 0), "the server process is gone");
});

test("an aborted run stops waiting for the server", async t => {
  const { root, head } = await repo(t);
  await writeFile(path.join(root, "a.ts"), "const x = BAD;\n");
  const previous = process.env.FAKE_LSP;
  process.env.FAKE_LSP = "hang";
  t.after(() => { if (previous === undefined) delete process.env.FAKE_LSP; else process.env.FAKE_LSP = previous; });
  const controller = new AbortController();
  setTimeout(() => controller.abort(), 200);
  const started = Date.now();
  await lspReport(root, head, fake({ timeoutMs: 20_000 }), controller.signal);
  assert(Date.now() - started < 3000);
});

test("fresh pi-lens diagnostics are reused instead of starting a server", async t => {
  const { root, head } = await repo(t);
  const file = path.join(root, "a.ts");
  await writeFile(file, "const x = 1;\n");
  const lens: LensLookup = absolute => absolute === file
    ? { ts: statSync(file).mtimeMs + 1, diagnostics: [{ severity: "error", line: 1, col: 7, message: "from lens", tool: "tsc", ruleId: "TS1" }] }
    : undefined;
  const report = await lspReport(root, head, fake({ servers: { typescript: ["/nonexistent/lsp-server"] } }), undefined, lens);
  assert.match(report, /a\.ts:1:7 error TS1 tsc: from lens/);
  assert.match(report, /pi-lens/);
  const stale: LensLookup = absolute => absolute === file ? { ts: 0, diagnostics: [] } : undefined;
  assert.equal(await lspReport(root, head, fake({ servers: { typescript: ["/nonexistent/lsp-server"] } }), undefined, stale), "", "stale lens data is not used");
});

test("withDiagnostics appends the block to the report and never fails the run", async () => {
  const base = (): SubAgent => ({ prompt: async () => ({ report: "Done.", toolErrors: 0 }), steer: async () => "", followUp: async () => "", abort: async () => {}, dispose() {} });
  const one = withDiagnostics(base(), async () => "## LSP diagnostics\nok");
  assert.equal((await one.prompt()).report, "Done.\n\n## LSP diagnostics\nok");
  const two = withDiagnostics(base(), async () => { throw new Error("boom"); });
  assert.equal((await two.prompt()).report, "Done.");
});

test("doctor view lists each language's server or why it is skipped", async t => {
  const root = await temp(t);
  await mkdir(path.join(root, "node_modules", ".bin"), { recursive: true });
  const servers = lspServers(root, fake({ servers: { typescript: [process.execPath, FAKE], python: false } }));
  assert.equal(servers.find(s => s.language === "typescript")!.command, process.execPath);
  assert.equal(servers.find(s => s.language === "python")!.command, undefined);
  assert.match(servers.find(s => s.language === "python")!.note, /off/);
});
