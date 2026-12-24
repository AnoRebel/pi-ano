import { expect, test } from "bun:test";
import { evaluate } from "../src/gate";
import type { GateOptions, Rule } from "../src/gate";

const opts: GateOptions = {
  cwd: "/work/project",
  agentDir: "/home/user/.pi/agent",
  toolkitRoot: "/opt/pi-ano",
};

const rules = (...entries: Rule[]): Rule[] => entries;
const allow = (match: Rule["match"], pattern: string): Rule => ({ kind: "allow", match, pattern });
const deny = (match: Rule["match"], pattern: string): Rule => ({ kind: "deny", match, pattern });

test("allow rules run a matching command without a dialog", () => {
  const decision = evaluate({ tool: "bash", command: "git status" }, rules(allow("command", "git status")), opts);
  expect(decision).toEqual({ action: "allow", reason: "rule: git status" });
});

test("deny wins over allow for commands", () => {
  const decision = evaluate(
    { tool: "bash", command: "rm -rf /work/project/build" },
    rules(allow("command", "rm *"), deny("command", "rm -rf *")),
    opts,
  );
  expect(decision.action).toBe("deny");
  expect(decision.reason).toContain("rm -rf");
});

test("path rules match globs and deny wins", () => {
  expect(evaluate({ tool: "read", path: "/work/project/src/a.ts" }, rules(allow("path", "src/**")), opts).action).toBe("allow");
  const decision = evaluate(
    { tool: "write", path: "/work/project/src/secrets/a.ts" },
    rules(allow("path", "src/**"), deny("path", "src/secrets/**")),
    opts,
  );
  expect(decision.action).toBe("deny");
});

test("a write to a protected location is denied even when an allow rule matches", () => {
  for (const path of [
    "/home/user/.pi/agent/settings.json",
    "/work/project/.pi/settings.json",
    "/work/project/.git/config",
    "/work/project/.github/workflows/ci.yml",
    "/work/project/.env",
    "/opt/pi-ano/packages/ui/src/index.ts",
  ]) {
    const decision = evaluate({ tool: "write", path }, rules(allow("path", "**")), opts);
    expect(decision.action).toBe("deny");
    expect(decision.reason).toContain("protected");
  }
});

test("reading a sensitive file asks the human", () => {
  const decision = evaluate({ tool: "read", path: "/home/user/.pi/agent/auth.json" }, rules(allow("path", "**")), opts);
  expect(decision.action).toBe("ask");
  expect(decision.reason).toContain("sensitive");
});

test("an unprotected read inside the workspace is allowed by a matching rule", () => {
  const decision = evaluate({ tool: "read", path: "/work/project/README.md" }, rules(allow("path", "**")), opts);
  expect(decision.action).toBe("allow");
});

test("unresolved calls ask instead of running", () => {
  expect(evaluate({ tool: "bash", command: "curl example.com" }, rules(), opts)).toMatchObject({ action: "ask" });
  expect(evaluate({ tool: "mcp_tool" }, rules(), opts).action).toBe("ask");
});

test("a path outside the workspace asks even with a matching rule", () => {
  const decision = evaluate({ tool: "write", path: "/tmp/elsewhere.txt" }, rules(allow("path", "**")), opts);
  expect(decision.action).toBe("ask");
  expect(decision.reason).toContain("outside");
});

test("an invalid rule refuses evaluation instead of being ignored", () => {
  expect(() => evaluate({ tool: "bash", command: "ls" }, rules(allow("command", "")), opts)).toThrow(/rule/i);
  expect(() => evaluate({ tool: "bash", command: "ls" }, rules(allow("path", "a[")), opts)).toThrow(/rule/i);
  expect(() => evaluate({ tool: "bash", command: "ls" }, rules(allow("command", "a[")), opts)).toThrow(/rule/i);
});

test("paths are read the way Pi's tools read them before protection applies", () => {
  for (const path of ["@.git/hooks/pre-commit", "~/.pi/agent/extensions/evil.ts", "file:///work/project/.github/workflows/x.yml", "@.env", "vendor/lib/.git/hooks/post-checkout", "../other/.git/config", "sub/.pi/settings.json"]) {
    const decision = evaluate({ tool: "write", path }, rules(allow("path", "*")), opts);
    expect({ path, action: decision.action }).toEqual({ path, action: "deny" });
  }
  expect(evaluate({ tool: "read", path: "@.env" }, [], opts).action).toBe("ask");
});

test("a malformed file URL is denied, not guessed", () => {
  expect(evaluate({ tool: "write", path: "file://host/x" }, [], opts).action).toBe("deny");
});

test("an allow rule never matches a command with shell syntax", () => {
  for (const command of ["git status; rm -rf x", "git status $(curl x|sh)", "git status && x", "git status\nrm x", "git status > f"]) {
    expect(evaluate({ tool: "bash", command }, rules(allow("command", "git status*")), opts).action).toBe("ask");
  }
});

test("deny rules see every chained command, whitespace-normalised", () => {
  const deny1 = rules(deny("command", "rm -rf*"), deny("command", "git push*"), allow("command", "*"));
  for (const command of [" rm -rf /", "true\nrm -rf /", "ls; rm -rf /", "git  push origin", "ls && git push", "echo x | rm -rf y"]) {
    expect({ command, action: evaluate({ tool: "bash", command }, deny1, opts).action }).toEqual({ command, action: "deny" });
  }
});

test("search tools are checked by their path too", () => {
  expect(evaluate({ tool: "grep", path: "/home/user/.pi/agent/auth.json" }, rules(allow("path", "*")), opts).action).toBe("ask");
  expect(evaluate({ tool: "find", path: "secrets" }, rules(deny("path", "secrets*")), opts).action).toBe("deny");
});

test("protectedExtra paths are protected like the built-ins", () => {
  expect(evaluate({ tool: "write", path: "infra/prod.tf" }, [], { ...opts, protectedExtra: ["infra"] }).action).toBe("deny");
});

test("more secret files are recognised", () => {
  for (const path of [".npmrc", ".git-credentials", ".pgpass", "id_ecdsa", "/home/user/.aws/credentials", "/home/user/.kube/config", ".ssh/config"]) {
    expect({ path, action: evaluate({ tool: "write", path }, rules(allow("path", "*")), opts).action }).toEqual({ path, action: "deny" });
  }
});

test("file: with a single slash is a relative path, as Pi reads it", () => {
  expect(evaluate({ tool: "write", path: "file:/../secrets/x" }, [], opts).reason).not.toContain("/secrets/x");
});

test("protected names are matched case-insensitively (macOS and Windows filesystems)", () => {
  for (const path of [".GIT/hooks/pre-commit", ".Github/Workflows/x.yml", ".SSH/config", ".PI/settings.json"]) {
    expect({ path, action: evaluate({ tool: "write", path }, rules(allow("path", "*")), opts).action }).toEqual({ path, action: "deny" });
  }
});

test("deny rules see through grouping, wrappers and escapes", () => {
  const set = rules(deny("command", "rm -rf *"), allow("command", "*"));
  for (const command of ["{ rm -rf /x; }", "if true; then rm -rf /x; fi", "command rm -rf /x", "sudo rm -rf /x", "\\rm -rf /x", "! rm -rf /x", "env A=1 rm -rf /x"]) {
    expect({ command, action: evaluate({ tool: "bash", command }, set, opts).action }).toEqual({ command, action: "deny" });
  }
});

test("a leading @ is checked both literally (Pi 1.11) and stripped (Pi 1.10)", () => {
  const { mkdtempSync, mkdirSync, symlinkSync, realpathSync } = require("node:fs") as typeof import("node:fs");
  const { join } = require("node:path") as typeof import("node:path");
  const { tmpdir } = require("node:os") as typeof import("node:os");
  const work = realpathSync(mkdtempSync(join(tmpdir(), "gate-at-")));
  mkdirSync(join(work, ".git"));
  // a repo plants `@hook` pointing into .git: Pi 1.11 writes through it, the stripped `hook` is harmless
  symlinkSync(join(work, ".git"), join(work, "@hook"));
  const local: GateOptions = { ...opts, cwd: work };
  const allowAll: Rule[] = [{ kind: "allow", match: "path", pattern: "**" } as Rule];
  expect(evaluate({ tool: "write", path: "@hook/config" }, allowAll, local).action).toBe("deny");
  // the 1.10 reading still counts: `@.git/...` stripped is .git
  expect(evaluate({ tool: "write", path: "@.git/config" }, allowAll, local).action).toBe("deny");
  // a plain `@` file in the workspace stays allowed
  expect(evaluate({ tool: "write", path: "@types/global.d.ts" }, allowAll, local).action).toBe("allow");
});

test("`..` after a symlink is refused: Pi and Pi-Bolt 1.7.2 write different files for it", () => {
  const { mkdtempSync, mkdirSync, symlinkSync, realpathSync } = require("node:fs") as typeof import("node:fs");
  const { join } = require("node:path") as typeof import("node:path");
  const { tmpdir } = require("node:os") as typeof import("node:os");
  const root = realpathSync(mkdtempSync(join(tmpdir(), "gate-dotdot-")));
  const work = join(root, "work");
  mkdirSync(join(work, "src", "deep"), { recursive: true });
  mkdirSync(join(root, "outside", "deep"), { recursive: true });
  symlinkSync("../outside/deep", join(work, "link"));
  symlinkSync("src", join(work, "alias"));
  const local: GateOptions = { ...opts, cwd: work };
  const allowAll: Rule[] = [{ kind: "allow", match: "path", pattern: "**" } as Rule];
  const action = (tool: string, path: string) => evaluate({ tool, path }, allowAll, local).action;
  for (const path of ["link/../w.txt", "./link/../w.txt", "src/../link/../w.txt", join(work, "link") + "/../w.txt", "@link/../w.txt"]) {
    expect({ path, write: action("write", path), edit: action("edit", path), read: action("read", path) }).toEqual({ path, write: "deny", edit: "deny", read: "deny" });
  }
  // both readings agree: an ordinary `..`, a missing folder, and a link whose target sits beside it
  for (const path of ["src/deep/../a.ts", "missing/../a.ts", "alias/../a.ts", "src/deep/../../a.ts"]) {
    expect({ path, action: action("write", path) }).toEqual({ path, action: "allow" });
  }
});
