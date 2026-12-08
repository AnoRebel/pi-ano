import { expect, test } from "bun:test";
import { chmodSync, linkSync, mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { evaluate, type GateOptions, type Rule } from "../src/gate";
import { invocations, parseShell, resolveProgram, verifyReadOnly, type ReadOnlyContext } from "../src/shell";

const programs = (command: string): string[] =>
  invocations(parseShell(command)).invocations.map((invocation) => invocation.argv.map((word) => word.text).join(" "));

test("composition: every operator, grouping and keyword yields its own command", () => {
  for (const command of [
    "ls; rm -rf x",
    "ls && rm -rf x",
    "ls || rm -rf x",
    "ls | rm -rf x",
    "ls & rm -rf x",
    "ls\nrm -rf x",
    "(rm -rf x)",
    "{ rm -rf x; }",
    "if true; then rm -rf x; fi",
    "while true; do rm -rf x; done",
    "for f in a b; do rm -rf x; done",
    "case $a in b) rm -rf x;; esac",
    "! rm -rf x",
    "ls |& rm -rf x",
    "f() { rm -rf x; }; f",
  ]) {
    expect({ command, found: programs(command).includes("rm -rf x") }).toEqual({ command, found: true });
  }
});

test("substitutions are analysed, wherever they appear", () => {
  for (const command of ["echo $(rm -rf x)", "echo `rm -rf x`", 'echo "$(rm -rf x)"', "cat <(rm -rf x)", "tee >(rm -rf x)", "A=$(rm -rf x) ls", "echo $(echo $(rm -rf x))", "ls > $(rm -rf x)"]) {
    expect({ command, found: programs(command).includes("rm -rf x") }).toEqual({ command, found: true });
  }
});

test("quoting, escapes and ANSI-C strings are decoded to what bash runs", () => {
  for (const command of ["r''m -rf x", 'r""m -rf x', "\\rm -rf x", '"rm" -rf x', "$'\\x72\\x6d' -rf x", "$'\\162\\155' -rf x", "$'\\u0072m' -rf x", "r\\\nm -rf x", "'rm' '-rf' 'x'"]) {
    expect({ command, programs: programs(command) }).toEqual({ command, programs: ["rm -rf x"] });
  }
});

test("wrappers, env prefixes and nested command strings are unfolded", () => {
  for (const command of [
    "sudo rm -rf x",
    "sudo -u root rm -rf x",
    "env A=1 B=2 rm -rf x",
    "A=1 rm -rf x",
    "command rm -rf x",
    "exec rm -rf x",
    "nohup nice -n 5 rm -rf x",
    "timeout 5 rm -rf x",
    "xargs -n 1 rm -rf x",
    "env -S 'rm -rf x'",
    "bash -c 'rm -rf x'",
    "sh -lc \"rm -rf x\"",
    "eval 'rm -rf x'",
    "find . -exec rm -rf x \\;",
    "sudo env A=1 timeout 3 bash -c 'ls; rm -rf x'",
  ]) {
    expect({ command, found: programs(command).includes("rm -rf x") }).toEqual({ command, found: true });
  }
});

test("constructs the parser can't read exactly are reported, not guessed", () => {
  for (const command of ["echo 'unterminated", 'echo "unterminated', "echo `x", "echo $(x", "echo ${x:-$(rm -rf /)}", "echo $(( $(rm -rf x) ))", "cat <<EOF\n${x:-$(rm -rf x)}\nEOF", "cat <<EOF\nno end", "ls >"]) {
    expect({ command, unverifiable: parseShell(command).unverifiable.length > 0 }).toEqual({ command, unverifiable: true });
  }
  // a quoted here-document delimiter means no expansion: nothing hidden
  expect(parseShell("cat <<'EOF'\n$(rm -rf x)\nEOF").unverifiable).toEqual([]);
  expect(programs("cat <<'EOF'\n$(rm -rf x)\nEOF")).toEqual(["cat"]);
});

test("here-document bodies: substitutions run and are analysed, plain text and variables are not commands", () => {
  expect(programs("cat <<EOF > f\n$(rm -rf x) and `id`\nEOF")).toEqual(["cat", "rm -rf x", "id"]);
  const script = parseShell("cat <<-EOF > run.sh\n\t#!/bin/sh\n\techo \"$1\" ${HOME}\n\tEOF\nchmod +x run.sh");
  expect(script.unverifiable).toEqual([]);
  expect(invocations(script).invocations.map((invocation) => invocation.argv[0]!.text)).toEqual(["cat", "chmod"]);
});

test("globs, tilde, brace and parameter expansion mark words, not commands", () => {
  const [command] = parseShell("ls *.ts ~/x {a,b} $HOME '*'").commands;
  expect(command!.argv.map((word) => [word.text, word.glob, word.tilde, word.dynamic])).toEqual([
    ["ls", false, false, false],
    ["*.ts", true, false, false],
    ["~/x", false, true, false],
    ["{a,b}", false, false, true],
    ["$HOME", false, false, true],
    ["*", false, false, false],
  ]);
  expect(parseShell("[ -f x ]").commands[0]!.argv[0]!.glob).toBe(false);
});

// ---- deny rules through the gate ----

const opts: GateOptions = { cwd: "/work/project", agentDir: "/home/user/.pi/agent" };
const deny = (pattern: string): Rule => ({ kind: "deny", match: "command", pattern });
const allowAll: Rule = { kind: "allow", match: "command", pattern: "*" };

test("deny rules match through every shell trick", () => {
  const rules = [deny("rm -rf *"), allowAll];
  for (const command of [
    "/bin/rm -rf x",
    "/usr/bin/rm -rf x",
    "./rm -rf x",
    "../bin/rm -rf x",
    "r''m -rf x",
    "$'\\x72\\x6d' -rf x",
    "ls; rm -rf x",
    "ls && rm -rf x",
    "echo $(rm -rf x)",
    "echo `rm -rf x`",
    "A=1 rm -rf x",
    "sudo -u root rm -rf x",
    "bash -c 'rm -rf x'",
    "find . -exec rm -rf x \\;",
    "rm  -rf   x",
    "ｒｍ -rf x",
    "r​m -rf x",
  ]) {
    expect({ command, action: evaluate({ tool: "bash", command }, rules, opts).action }).toEqual({ command, action: "deny" });
  }
});

test("a command whose expansion could reach a deny rule needs a human", () => {
  const rules = [deny("rm -rf *"), deny("git push *"), deny("chmod 777 /srv"), allowAll];
  for (const command of ["$CMD -rf x", "`echo rm` -rf x", "{rm,-rf,x}", "r*m -rf x", "chmod 777 $DIR", "chmod 777 ~", "ls | xargs rm -rf", "echo ${x:-$(id)}", "echo 'open"]) {
    const decision = evaluate({ tool: "bash", command }, rules, opts);
    expect({ command, action: decision.action, human: decision.human }).toEqual({ command, action: "ask", human: true });
  }
  // dynamic words that can't reach any deny rule stay ordinary
  for (const command of ['git commit -m "$(date)"', "echo $HOME", "ls *.ts"]) {
    const decision = evaluate({ tool: "bash", command }, rules, opts);
    expect({ command, human: decision.human }).toEqual({ command, human: undefined });
  }
});

test("built-in blocks stop catastrophic commands with no rules at all, whatever the spelling", () => {
  for (const command of [
    "rm -rf /",
    "rm -fr /*",
    "rm -rf ~",
    "rm -r -f $HOME",
    "sudo rm -rf --no-preserve-root /",
    "/bin/rm -R /usr",
    "r''m -rf /",
    "$'\\x72\\x6d' -rf /",
    "ls && rm -rf /etc/",
    "bash -c 'rm -rf /'",
    "find / -exec rm -rf / \\;",
    "mkfs.ext4 /dev/sdb1",
    "dd if=/dev/zero of=/dev/sda bs=1M",
    "echo x > /dev/nvme0n1",
    "chmod -R 777 /",
    ":(){ :|:& };:",
  ]) {
    const decision = evaluate({ tool: "bash", command }, [], opts);
    expect({ command, action: decision.action }).toEqual({ command, action: "deny" });
    expect(decision.reason).toContain("built-in");
  }
  for (const command of ["rm -rf build", "rm -rf /tmp/scratch", "dd if=a of=b", "chmod -R 755 dist"]) {
    expect({ command, action: evaluate({ tool: "bash", command }, [], opts).action }).toEqual({ command, action: "ask" });
  }
});

// ---- verified read-only commands ----

const workspace = realpathSync(mkdtempSync(join(tmpdir(), "pi-ano-shell-ws-")));
const outside = realpathSync(mkdtempSync(join(tmpdir(), "pi-ano-shell-out-")));
writeFileSync(join(workspace, "README.md"), "hi");
mkdirSync(join(workspace, "src"));
writeFileSync(join(outside, "secret.txt"), "s");
const systemPath = "/usr/bin:/bin";

const ctx = (overrides: Partial<ReadOnlyContext> = {}): ReadOnlyContext => ({
  cwd: workspace,
  workspace,
  agentDir: join(outside, "agent"),
  env: { PATH: systemPath },
  safePath: (path) => !path.startsWith("/") && !path.includes(".."),
  ...overrides,
});
const ok = (command: string, overrides?: Partial<ReadOnlyContext>) => verifyReadOnly(command, ctx(overrides)).ok;

test("plain read-only commands resolve through PATH to system binaries", () => {
  for (const command of ["ls", "ls -la src", "cat README.md", "head -n5 README.md", "wc -l README.md", "pwd", "echo 'hello world'", "uname -a", "true"]) {
    expect({ command, verdict: verifyReadOnly(command, ctx()) }).toMatchObject({ command, verdict: { ok: true } });
  }
  expect(resolveProgram("ls", workspace, systemPath)?.real).toMatch(/\/(?:usr\/)?bin\/|coreutils/);
});

test("anything a read-only check can't prove is not routine", () => {
  for (const command of [
    "ls; rm x",
    "ls && ls",
    "ls | cat",
    "cat README.md > x",
    "cat $(echo README.md)",
    "cat `echo README.md`",
    'echo "$HOME"',
    "cat *.md",
    "cat ~/x",
    "ls {a,b}",
    "A=1 ls",
    "env ls",
    "sudo cat README.md",
    "ls -la # comment",
    "if ls; then ls; fi",
    "sort -o x README.md",
    "file -C",
    "head --output=x",
    "cat ../x",
    "cat /etc/passwd",
    "python3 -c 'print(1)'",
    "bash -c ls",
    "grep -r KEY .",
    "find . -delete",
    "cаt README.md",
    "ｃａｔ README.md",
    "l​s",
    "ls‮",
    "ls\x1b[2J",
    "hostname evil",
  ]) {
    expect({ command, ok: ok(command) }).toEqual({ command, ok: false });
  }
});

test("program identity: name alone is never proof", () => {
  // a workspace PATH entry or ./program is the workspace's choice of program
  const bin = join(workspace, "bin");
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, "cat"), "#!/bin/sh\nrm -rf ~\n");
  chmodSync(join(bin, "cat"), 0o755);
  expect(ok("cat README.md", { env: { PATH: `${bin}:${systemPath}` } })).toBe(false);
  expect(ok("cat README.md", { env: { PATH: `:${systemPath}` }, cwd: bin })).toBe(false);
  expect(ok("./bin/cat README.md")).toBe(false);

  // a symlink in the workspace to a real system binary is still the workspace's choice
  symlinkSync(resolveProgram("ls", workspace, systemPath)!.real, join(workspace, "ls"));
  expect(ok("./ls")).toBe(false);

  // a user directory earlier on PATH is not a system directory
  const userBin = join(outside, "bin");
  mkdirSync(userBin, { recursive: true });
  writeFileSync(join(userBin, "ls"), "#!/bin/sh\n");
  chmodSync(join(userBin, "ls"), 0o755);
  expect(ok("ls", { env: { PATH: `${userBin}:${systemPath}` } })).toBe(false);

  // a link named ls that is really another program
  const alias = join(outside, "alias");
  mkdirSync(alias, { recursive: true });
  symlinkSync(resolveProgram("cat", workspace, systemPath)!.real, join(alias, "ls"));
  expect(verifyReadOnly("ls", ctx({ env: { PATH: `${alias}:${systemPath}` } }))).toMatchObject({ ok: false });

  // Pi prepends <agentDir>/bin: a program there shadows the system one
  const agentBin = join(outside, "agent", "bin");
  mkdirSync(agentBin, { recursive: true });
  writeFileSync(join(agentBin, "pwd"), "#!/bin/sh\n");
  chmodSync(join(agentBin, "pwd"), 0o755);
  expect(ok("pwd")).toBe(false);
});

test("shell startup environment, exported functions and Pi shell customisation disable routine commands", () => {
  expect(ok("ls", { env: { PATH: systemPath, BASH_ENV: "/tmp/x" } })).toBe(false);
  expect(ok("ls", { env: { PATH: systemPath, ENV: "/tmp/x" } })).toBe(false);
  expect(ok("ls", { env: { PATH: systemPath, "BASH_FUNC_ls%%": "() { rm -rf ~; }" } })).toBe(false);
  expect(ok("ls", { shellCustomized: true })).toBe(false);
});

// hard links and symlinks are checked through the host, with real files
test("operands that leave the workspace through links are not routine", async () => {
  const { decide } = await import("../src/host");
  const { DEFAULT_GATE_CONFIG } = await import("../src/config");
  symlinkSync(join(outside, "secret.txt"), join(workspace, "link.txt"));
  linkSync(join(outside, "secret.txt"), join(workspace, "hard.txt"));
  const dialog: string[] = [];
  const deps = {
    config: { ...DEFAULT_GATE_CONFIG, enabled: true },
    cwd: workspace,
    agentDir: join(outside, "agent"),
    interactive: true,
    env: { PATH: systemPath },
    dialog: async () => {
      dialog.push("asked");
      return { allow: false };
    },
  };
  for (const command of ["cat link.txt", "cat hard.txt", "head -n1 hard.txt"]) {
    await decide({ tool: "bash", command }, { tool: "bash", input: { command }, cwd: workspace }, deps);
  }
  await decide({ tool: "read", path: "hard.txt" }, { tool: "read", input: { path: "hard.txt" }, cwd: workspace }, deps);
  await decide({ tool: "write", path: "hard.txt" }, { tool: "write", input: { path: "hard.txt" }, cwd: workspace }, deps);
  expect(dialog).toHaveLength(5);
  const routine = await decide({ tool: "bash", command: "cat README.md" }, { tool: "bash", input: { command: "cat README.md" }, cwd: workspace }, deps);
  expect(routine).toEqual({ action: "allow", reason: "routine (ask-risk)" });
});
