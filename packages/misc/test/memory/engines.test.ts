import { expect, test } from "bun:test";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { commandEngine, modelEngine, runCommand, splitCommand } from "../../src/memory/engines";
import { tempStore } from "./helpers";

test("command templates split without a shell", () => {
  expect(splitCommand("claude -p --model haiku")).toEqual(["claude", "-p", "--model", "haiku"]);
  expect(splitCommand(`run 'a b' "c \\"d\\"" e\\ f ''`)).toEqual(["run", "a b", 'c "d"', "e f", ""]);
  expect(splitCommand("echo hi; rm -rf ~ | cat $HOME")).toEqual(["echo", "hi;", "rm", "-rf", "~", "|", "cat", "$HOME"]);
  expect(() => splitCommand("echo 'open")).toThrow(/unterminated/);
  expect(splitCommand("   ")).toEqual([]);
});

function fake(dir: string, body: string): string {
  const file = join(dir, `fake-${Math.random().toString(36).slice(2)}.js`);
  writeFileSync(file, body);
  return `${JSON.stringify(process.execPath)} ${JSON.stringify(file)}`;
}

test("a fake harness gets the prompt on stdin and its stdout comes back", async () => {
  const { dir } = tempStore();
  const echo = fake(dir, `let s="";process.stdin.on("data",d=>s+=d);process.stdin.on("end",()=>process.stdout.write(JSON.stringify({proposals:[],seen:s.length,child:process.env.PI_ANO_MEMORY_CHILD,arg:process.argv[2]??null})));`);
  const out = JSON.parse(await commandEngine(echo, 10_000)("SYSTEM", "USER", new AbortController().signal));
  expect(out.seen).toBe("SYSTEM\n\n---\n\nUSER".length);
  expect(out.child).toBe("1");
  // Shell syntax in the template is an argument, never a second command.
  const marker = join(dir, "pwned");
  const injected = JSON.parse(await runCommand(`${echo} ;touch ${marker}`, "", { timeoutMs: 10_000 }));
  expect(injected.arg).toBe(";touch");
  expect(existsSync(marker)).toBe(false);
});

test("non-zero exit, timeout, abort and a missing binary reject", async () => {
  const { dir } = tempStore();
  await expect(runCommand(fake(dir, `console.error("bad auth");process.exit(3)`), "", { timeoutMs: 10_000 })).rejects.toThrow(/exited 3: bad auth/);
  await expect(runCommand(fake(dir, `setTimeout(()=>{},60000)`), "", { timeoutMs: 300 })).rejects.toThrow(/timed out/);
  const controller = new AbortController();
  const pending = runCommand(fake(dir, `setTimeout(()=>{},60000)`), "", { timeoutMs: 60_000, signal: controller.signal });
  setTimeout(() => controller.abort(), 100);
  await expect(pending).rejects.toThrow(/aborted/);
  await expect(runCommand("definitely-not-a-binary-xyz", "", { timeoutMs: 5000 })).rejects.toThrow();
  await expect(runCommand("", "", { timeoutMs: 5000 })).rejects.toThrow(/no command/);
});

test("model engine uses streamSimple, else complete, and surfaces errors", async () => {
  const signal = new AbortController().signal;
  const seen: unknown[] = [];
  const reply = { stopReason: "stop", content: [{ type: "text", text: '{"proposals":' }, { type: "thinking" }, { type: "text", text: "[]}" }] };
  const streaming = modelEngine({ streamSimple: (_m, context) => { seen.push(context); return { result: async () => reply }; } }, { id: "m" });
  expect(await streaming("SYS", "USR", signal)).toBe('{"proposals":[]}');
  expect((seen[0] as { systemPrompt: string }).systemPrompt).toBe("SYS");
  const completing = modelEngine({ complete: async () => reply }, { id: "m" });
  expect(await completing("SYS", "USR", signal)).toBe('{"proposals":[]}');
  const failing = modelEngine({ complete: async () => ({ stopReason: "error", errorMessage: "quota" }) }, {});
  await expect(failing("a", "b", signal)).rejects.toThrow("quota");
});
