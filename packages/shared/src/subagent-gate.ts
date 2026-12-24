/**
 * How a permission gate (automode) learns what a `subagent` call would really do. The arguments do
 * not say it: a template, a profile or a run ID decides the mode and whether an external ACP agent
 * runs it. The package that owns the tool answers; with no answer the gate asks the person.
 */
const KEY = Symbol.for("pi-ano.subagent-gate.v1");
/** True when the call changes nothing by itself and every run it starts or talks to stays gated. */
export type SubagentCheck = (input: Record<string, unknown>, cwd: string) => Promise<boolean>;

export function setSubagentCheck(check: SubagentCheck): void {
  (globalThis as { [KEY]?: SubagentCheck })[KEY] = check;
}
export async function subagentCallIsQuiet(input: Record<string, unknown>, cwd: string): Promise<boolean> {
  const check = (globalThis as { [KEY]?: SubagentCheck })[KEY];
  if (typeof check !== "function") return false;
  try { return await check(input, cwd) === true; } catch { return false; }
}
