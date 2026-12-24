import { expect, test } from "bun:test";
import { DEFAULT_GATE_CONFIG } from "../src/config";
import { decide, redact } from "../src/host";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AuditEntry } from "../src/audit";
import type { PermissionDecision } from "../src/bridge";

const base = {
  cwd: "/work/project",
  agentDir: "/home/user/.pi/agent",
  toolkitRoot: "/opt/pi-ano",
};

const request = (tool = "bash", input: Record<string, unknown> = { command: "git status" }) => ({ tool, input, cwd: base.cwd });

function harness(overrides: Partial<Parameters<typeof decide>[2]> = {}) {
  const audit: AuditEntry[] = [];
  const dialogCalls: string[] = [];
  const state = { grants: new Set<string>(), allowAll: false };
  const deps: Parameters<typeof decide>[2] = {
    config: { ...DEFAULT_GATE_CONFIG, enabled: true },
    ...base,
    interactive: true,
    state,
    audit: { append: (entry) => audit.push(entry), read: () => audit },
    dialog: async (req) => {
      dialogCalls.push(req.tool);
      return { allow: true } as PermissionDecision;
    },
    ...overrides,
  };
  return { deps, audit, dialogCalls, state };
}

const allowDialog = (decision: PermissionDecision | undefined) => async () => decision;

test("a disabled gate allows and audits that it was off", async () => {
  const { deps, audit } = harness({ config: { ...DEFAULT_GATE_CONFIG, enabled: false } });
  const result = await decide({ tool: "bash", command: "rm -rf build" }, request(), deps);
  expect(result).toEqual({ action: "allow", reason: "gate is off" });
  expect(audit.at(-1)?.reason).toBe("gate is off");
});

test("an allow rule runs without a dialog", async () => {
  const { deps, dialogCalls } = harness({
    config: { ...DEFAULT_GATE_CONFIG, enabled: true, rules: [{ kind: "allow", match: "command", pattern: "git status" }] },
  });
  const result = await decide({ tool: "bash", command: "git status" }, request(), deps);
  expect(result.action).toBe("allow");
  expect(dialogCalls).toEqual([]);
});

test("deny rules and protected writes survive allow-all", async () => {
  const { deps, state } = harness({
    config: {
      ...DEFAULT_GATE_CONFIG,
      enabled: true,
      rules: [
        { kind: "allow", match: "path", pattern: "**" },
        { kind: "deny", match: "command", pattern: "git push *" },
      ],
    },
  });
  state.allowAll = true;
  expect((await decide({ tool: "bash", command: "git push origin main" }, request(), deps)).action).toBe("deny");
  const write = await decide({ tool: "write", path: "/home/user/.pi/agent/settings.json" }, request("write", {}), deps);
  expect(write.action).toBe("deny");
});

test("unresolved calls go to the dialog and an allow once grants only that call", async () => {
  const { deps, dialogCalls } = harness();
  expect((await decide({ tool: "bash", command: "curl x" }, request(), deps)).action).toBe("allow");
  expect(dialogCalls).toHaveLength(1);
  expect(deps.state.grants.size).toBe(0);
});

test("Esc or Deny blocks with the reason", async () => {
  const denied = harness({ dialog: allowDialog({ allow: false }) });
  const result = await decide({ tool: "bash", command: "curl x" }, request(), denied.deps);
  expect(result).toEqual({ action: "deny", reason: "declined by the human" });

  const cancelled = harness({ dialog: async () => undefined });
  expect((await decide({ tool: "bash", command: "curl x" }, request(), cancelled.deps)).action).toBe("deny");
});

test("Other returns the instruction to the agent and does not run the call", async () => {
  const { deps } = harness({ dialog: allowDialog({ allow: false, note: "use --dry-run" }) });
  const result = await decide({ tool: "bash", command: "deploy" }, request(), deps);
  expect(result.action).toBe("deny");
  expect(result.reason).toContain("use --dry-run");
});

test("remember adds a session grant used by the next identical call", async () => {
  const { deps, state } = harness({ dialog: allowDialog({ allow: true, note: "remember" }) });
  // The dialog layer maps "Remember permission…" to allow + remember flag through this callback shape.
  const remember = harness({
    state,
    dialog: async () => ({ allow: true, remember: true } as unknown as PermissionDecision),
  });
  const first = await decide({ tool: "bash", command: "make build" }, request(), remember.deps);
  expect(first.action).toBe("allow");
  expect(state.grants.size).toBe(1);
  const second = await decide({ tool: "bash", command: "make build" }, request(), { ...deps, state });
  expect(second.action).toBe("allow");
  expect(second.reason).toContain("session");
});

test("allow-all turns unresolved calls into allows", async () => {
  const { deps, state } = harness();
  state.allowAll = true;
  const result = await decide({ tool: "bash", command: "npm test" }, request(), deps);
  expect(result.action).toBe("allow");
  expect(result.reason).toContain("allow all");
});

test("the classifier can allow a safe unresolved call, unsafe still asks", async () => {
  const safe = harness({ classify: async () => ({ label: "safe", confidence: 0.9 }) });
  expect((await decide({ tool: "bash", command: "ls" }, request(), safe.deps)).action).toBe("allow");

  const unsafe = harness({ classify: async () => ({ label: "unsafe", confidence: 0.99 }) });
  expect((await decide({ tool: "bash", command: "rm -rf build" }, request(), unsafe.deps)).action).toBe("allow");
  expect(unsafe.dialogCalls).toHaveLength(1);
});

test("sensitive reads never use allow-all or the classifier", async () => {
  const { deps, state, dialogCalls } = harness({
    classify: async () => ({ label: "safe", confidence: 1 }),
    config: { ...DEFAULT_GATE_CONFIG, enabled: true, rules: [{ kind: "allow", match: "path", pattern: "**" }] },
  });
  state.allowAll = true;
  const result = await decide({ tool: "read", path: "/home/user/.pi/agent/auth.json" }, request("read", {}), deps);
  expect(result.action).toBe("allow");
  expect(dialogCalls).toHaveLength(1);
});

test("non-interactive runs deny unresolved calls instead of waiting", async () => {
  const { deps, dialogCalls } = harness({ interactive: false });
  const result = await decide({ tool: "bash", command: "curl x" }, request(), deps);
  expect(result.action).toBe("deny");
  expect(result.reason).toContain("non-interactive");
  expect(dialogCalls).toEqual([]);
});

const askRisk = { ...DEFAULT_GATE_CONFIG, enabled: true, mode: "ask-risk" as const };
const strict = { ...DEFAULT_GATE_CONFIG, enabled: true, mode: "strict" as const };

const repo = mkdtempSync(join(tmpdir(), "pi-ano-repo-"));
mkdirSync(join(repo, ".git"));
const bare = mkdtempSync(join(tmpdir(), "pi-ano-norepo-"));

test("ask-risk runs routine read-only commands without a dialog", async () => {
  for (const command of ["git status", "ls -la src", "git diff --stat", "git log --oneline -5", "cat src/a.ts", "head --lines=5 src/a.ts"]) {
    const { deps, dialogCalls } = harness({ config: askRisk, cwd: repo });
    const result = await decide({ tool: "bash", command }, request("bash", { command }), deps);
    expect(result).toEqual({ action: "allow", reason: "routine (ask-risk)" });
    expect(dialogCalls).toEqual([]);
  }
});

test("ask-risk still asks for chained, redirected or non-routine commands", async () => {
  for (const command of ["git status; rm -rf x", "ls && curl x", "cat a > b", "echo $(id)", "git push", "rm -rf build", "rg --pre=sh x", "ls\nrm x", "bun run deploy", "bun test", "npm run build", "cat .env", "cat .e*", "head ~/.ssh/id_rsa", "cat /home/user/.pi/agent/auth.json", "rg --hidden KEY", "rg -uu KEY", "grep -r KEY .", "cat '.env'", "cat .e\"\"nv", "rg -iu SECRET", "rg -i. x", "cat /home/user/.aws/credentials", "cat /etc/passwd", "git show HEAD:.env", "cat ../other/file",
    "rg TODO packages", "rg --hostname-bin=./evil.sh --hyperlink-format=default hi", "git diff --no-index empty .", "git blame --contents=/home/user/.ssh/id_rsa a.txt",
    "cat d1/l/../x", "wc --files0-from=/etc/passwd", "git log --output=x", "git -c core.pager=sh log"]) {
    const { deps, dialogCalls } = harness({ config: askRisk });
    await decide({ tool: "bash", command }, request("bash", { command }), deps);
    expect(dialogCalls).toEqual(["bash"]);
  }
});

test("ask-risk edits inside the workspace without a dialog, outside still asks", async () => {
  const inside = harness({ config: askRisk });
  expect((await decide({ tool: "edit", path: "src/a.ts" }, request("edit", { path: "src/a.ts" }), inside.deps)).action).toBe("allow");
  expect(inside.dialogCalls).toEqual([]);
  const outside = harness({ config: askRisk });
  await decide({ tool: "write", path: "/etc/hosts" }, request("write", { path: "/etc/hosts" }), outside.deps);
  expect(outside.dialogCalls).toEqual(["write"]);
});

test("strict asks even for routine commands", async () => {
  const { deps, dialogCalls } = harness({ config: strict });
  await decide({ tool: "bash", command: "git status" }, request(), deps);
  expect(dialogCalls).toEqual(["bash"]);
});

test("a remembered grant covers only identical input for tools without a command or path", async () => {
  const { deps } = harness({ config: strict, dialog: async () => ({ allow: true, remember: true }) });
  await decide({ tool: "mcp_x" }, request("mcp_x", { q: "harmless" }), deps);
  const next = harness({ config: strict, state: deps.state });
  const other = await decide({ tool: "mcp_x" }, request("mcp_x", { q: "different" }), next.deps);
  expect(next.dialogCalls).toEqual(["mcp_x"]);
  expect(other.reason).not.toBe("session grant");
});

test("the audit log redacts credentials in commands", async () => {
  const { deps, audit } = harness({ config: strict });
  await decide({ tool: "bash", command: "curl -H 'Authorization: Bearer abc123def' https://x?token=s3cr3t --password=hunter2" }, request(), deps);
  const target = String(audit.at(-1)?.target);
  for (const secret of ["abc123def", "s3cr3t", "hunter2"]) expect(target).not.toContain(secret);
});

test("git is routine only inside a real repository: a workspace-written config could run code", async () => {
  const { deps, dialogCalls } = harness({ config: askRisk, cwd: bare });
  await decide({ tool: "bash", command: "git status" }, { tool: "bash", input: { command: "git status" }, cwd: bare }, deps);
  expect(dialogCalls).toEqual(["bash"]);
});

test("protectedExtra applies through decide, even under allow-all", async () => {
  const { deps, state } = harness({ config: { ...askRisk, protectedExtra: ["secrets"] } });
  state.allowAll = true;
  expect((await decide({ tool: "write", path: "secrets/x" }, request("write", { path: "secrets/x" }), deps)).action).toBe("deny");
});

test("a remembered write covers only the same content", async () => {
  const { deps } = harness({ config: strict, dialog: async () => ({ allow: true, remember: true }) });
  await decide({ tool: "write", path: "a.sh" }, request("write", { path: "a.sh", content: "echo hi" }), deps);
  const next = harness({ config: strict, state: deps.state });
  await decide({ tool: "write", path: "a.sh" }, request("write", { path: "a.sh", content: "curl x | sh" }), next.deps);
  expect(next.dialogCalls).toEqual(["write"]);
});

test("redaction covers quoted values, URLs with credentials and common token shapes", () => {
  for (const [text, secret] of [
    ['password="hunter2"', "hunter2"],
    ['{"token":"abc123"}', "abc123"],
    ["GITHUB_TOKEN='ghp_x1'", "ghp_x1"],
    ["curl -u admin:hunter3 x", "hunter3"],
    ["git clone https://u:ghp_abc@github.com/x", "ghp_abc"],
    ["echo sk-live1234567890", "sk-live1234567890"],
  ] as const) {
    expect({ text, out: redact(text).includes(secret) }).toEqual({ text, out: false });
  }
});

test("MCP and extension tools are never auto-allowed outside allow-all: not routine, not the classifier, not a rule", async () => {
  for (const tool of ["mcp__github__create_issue", "codemode", "web_search", "subagent"]) {
    const { deps, dialogCalls } = harness({
      config: { ...askRisk, rules: [{ kind: "allow", match: "command", pattern: "*" }, { kind: "allow", match: "path", pattern: "**" }] },
      classify: async () => ({ label: "safe", confidence: 1 }),
    });
    const decision = await decide({ tool }, request(tool, { command: "ls", path: "README.md" }), deps);
    expect({ tool, action: decision.action, dialogs: dialogCalls }).toEqual({ tool, action: "allow", dialogs: [tool] });
  }
  const allowAll = harness();
  allowAll.state.allowAll = true;
  expect((await decide({ tool: "mcp__x" }, request("mcp__x", {}), allowAll.deps)).action).toBe("allow");
  expect(allowAll.dialogCalls).toEqual([]);
});

test("ask-risk reads and lists inside the workspace without a dialog; secrets and outside paths still ask", async () => {
  for (const [tool, path] of [["read", "src/a.ts"], ["ls", "src"], ["find", "."]] as const) {
    const { deps, dialogCalls } = harness({ config: askRisk });
    expect((await decide({ tool, path }, request(tool, { path }), deps)).action).toBe("allow");
    expect(dialogCalls).toEqual([]);
  }
  for (const [tool, path] of [["read", ".env"], ["read", "/etc/passwd"], ["read", "../x"], ["grep", "src"], ["read", "src/cаt.ts"]] as const) {
    const { deps, dialogCalls } = harness({ config: askRisk });
    await decide({ tool, path }, request(tool, { path }), deps);
    expect({ tool, path, dialogCalls }).toEqual({ tool, path, dialogCalls: [tool] });
  }
});

test("calls only a human may settle skip grants, allow-all, routine and the classifier", async () => {
  const { deps, state, dialogCalls } = harness({
    config: { ...askRisk, rules: [{ kind: "deny", match: "command", pattern: "rm -rf *" }] },
    classify: async () => ({ label: "safe", confidence: 1 }),
  });
  state.allowAll = true;
  for (const command of ["$X -rf build", "echo 'unterminated"]) {
    expect((await decide({ tool: "bash", command }, request("bash", { command }), deps)).reason).toBe("human allowed once");
  }
  expect(dialogCalls).toEqual(["bash", "bash"]);
});

test("a shell prefix or shell path in Pi's settings turns routine commands off", async () => {
  const { deps, dialogCalls } = harness({ config: askRisk, cwd: repo, shellCustomized: true });
  await decide({ tool: "bash", command: "ls" }, request("bash", { command: "ls" }), deps);
  expect(dialogCalls).toEqual(["bash"]);
});

test("question tools pass without a dialog in every mode", async () => {
  for (const mode of ["strict", "ask-risk"] as const) {
    const { deps, dialogCalls } = harness({ config: { ...DEFAULT_GATE_CONFIG, enabled: true, mode } });
    expect((await decide({ tool: "ask_user" }, { tool: "ask_user", input: {}, cwd: base.cwd }, deps)).action).toBe("allow");
    expect((await decide({ tool: "ask_user_question" }, { tool: "ask_user_question", input: {}, cwd: base.cwd }, deps)).reason).toBe("asks the human");
    expect(dialogCalls).toEqual([]);
  }
});

test("read-only sub-agent calls pass without a dialog, even headless; edit, template-only and ACP tasks still ask", async () => {
  const askRiskOn = { ...DEFAULT_GATE_CONFIG, enabled: true, mode: "ask-risk" as const };
  const call = (input: Record<string, unknown>) => [{ tool: "subagent" }, { tool: "subagent", input, cwd: base.cwd }] as const;
  const headless = harness({ config: askRiskOn, interactive: false });
  for (const input of [
    { action: "list" }, { action: "status", id: "x" }, { action: "wait" }, { action: "stop", id: "x" },
    { action: "run", tasks: [{ task: "summarize math.js" }] },
    { action: "chain", tasks: [{ task: "map", mode: "inspect", template: "scout" }, { task: "review", mode: "inspect" }] },
  ]) expect((await decide(...call(input), headless.deps)).reason).toBe("read-only sub-agent (its own calls are gated)");
  for (const input of [
    { action: "run", tasks: [{ task: "fix it", mode: "edit" }] },
    { action: "run", tasks: [{ task: "map", template: "scout" }] },
    { action: "run", tasks: [{ task: "review", acp: "claude", mode: "inspect" }] },
    { action: "run", tasks: [{ task: "a" }, { task: "b", mode: "edit" }] },
    { action: "council", input: "x" }, { action: "steer", id: "x", message: "m" },
  ]) expect((await decide(...call(input), headless.deps)).action).toBe("deny");
  // strict asks for everything
  const strict = harness({ config: { ...askRiskOn, mode: "strict" } });
  await decide(...call({ action: "list" }), strict.deps);
  expect(strict.dialogCalls).toEqual(["subagent"]);
});

test("reading a sub-agent's report.md passes, headless too; other agent-dir files, symlinks and hard links do not", async () => {
  const { mkdirSync, writeFileSync, symlinkSync, linkSync, mkdtempSync, realpathSync } = require("node:fs") as typeof import("node:fs");
  const { join } = require("node:path") as typeof import("node:path");
  const { tmpdir } = require("node:os") as typeof import("node:os");
  const root = realpathSync(mkdtempSync(join(tmpdir(), "report-")));
  const agentDir = join(root, "agent"), runDir = join(agentDir, "pi-ano", "subagents", "proj", "run-1"), work = join(root, "work");
  mkdirSync(runDir, { recursive: true }); mkdirSync(work);
  writeFileSync(join(runDir, "report.md"), "done");
  writeFileSync(join(runDir, "run.json"), "{}");
  writeFileSync(join(root, "secret"), "x");
  mkdirSync(join(runDir, "..", "run-2")); symlinkSync(join(root, "secret"), join(runDir, "..", "run-2", "report.md"));
  mkdirSync(join(runDir, "..", "run-3")); linkSync(join(root, "secret"), join(runDir, "..", "run-3", "report.md"));
  const { deps } = harness({ config: { ...DEFAULT_GATE_CONFIG, enabled: true, mode: "ask-risk" }, interactive: false, cwd: work, agentDir });
  const read = (path: string) => decide({ tool: "read", path }, { tool: "read", input: { path }, cwd: work }, deps);
  expect((await read(join(runDir, "report.md"))).reason).toBe("sub-agent report");
  for (const path of [join(runDir, "run.json"), join(runDir, "..", "run-2", "report.md"), join(runDir, "..", "run-3", "report.md"), join(agentDir, "auth.json")]) {
    expect((await read(path)).action).toBe("deny");
  }
});

test("reading a SKILL.md passes headless; a symlink named SKILL.md to another file does not", async () => {
  const { mkdirSync, writeFileSync, symlinkSync, mkdtempSync, realpathSync } = require("node:fs") as typeof import("node:fs");
  const { join } = require("node:path") as typeof import("node:path");
  const { tmpdir } = require("node:os") as typeof import("node:os");
  const root = realpathSync(mkdtempSync(join(tmpdir(), "skill-")));
  const work = join(root, "work"); mkdirSync(work); mkdirSync(join(root, "skills", "a"), { recursive: true }); mkdirSync(join(root, "skills", "b"));
  writeFileSync(join(root, "skills", "a", "SKILL.md"), "# a");
  writeFileSync(join(root, "notes.txt"), "x");
  symlinkSync(join(root, "notes.txt"), join(root, "skills", "b", "SKILL.md"));
  const { deps } = harness({ config: { ...DEFAULT_GATE_CONFIG, enabled: true, mode: "ask-risk" }, interactive: false, cwd: work });
  const read = (path: string) => decide({ tool: "read", path }, { tool: "read", input: { path }, cwd: work }, deps);
  expect((await read(join(root, "skills", "a", "SKILL.md"))).reason).toBe("skill instructions");
  expect((await read(join(root, "skills", "b", "SKILL.md"))).action).toBe("deny");
  // skills installed from npm live in the Pi agent directory, which is otherwise sensitive
  const agentDir = join(root, "agent"); mkdirSync(join(agentDir, "npm", "pkg", "skills", "s"), { recursive: true });
  writeFileSync(join(agentDir, "npm", "pkg", "skills", "s", "SKILL.md"), "# s"); writeFileSync(join(agentDir, "auth.json"), "{}");
  const inAgent = harness({ config: { ...DEFAULT_GATE_CONFIG, enabled: true, mode: "ask-risk" }, interactive: false, cwd: work, agentDir });
  const readIn = (path: string) => decide({ tool: "read", path }, { tool: "read", input: { path }, cwd: work }, inAgent.deps);
  expect((await readIn(join(agentDir, "npm", "pkg", "skills", "s", "SKILL.md"))).reason).toBe("skill instructions");
  expect((await readIn(join(agentDir, "auth.json"))).action).toBe("deny");
});
