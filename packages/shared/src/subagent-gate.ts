/**
 * How a permission gate (automode) learns what a call to one of our own tools would really do. For
 * `subagent` a template, a profile or a run ID decides the mode and whether an external ACP agent runs
 * it; for `sessions`, whether the other Pi has a gate of its own. The package that owns the tool
 * answers; with no answer the gate asks the person.
 */
const key = (tool: string) => Symbol.for(`pi-ano.${tool}-gate.v1`);
const GATE = Symbol.for("pi-ano.gate-on.v1");
const slots = globalThis as unknown as Record<symbol, unknown>;
/** True when the call changes nothing by itself and everything it starts or talks to stays gated. */
export type SubagentCheck = (input: Record<string, unknown>, cwd: string) => Promise<boolean>;

export function setQuietCheck(tool: string, check: SubagentCheck): void { slots[key(tool)] = check; }
export async function callIsQuiet(tool: string, input: Record<string, unknown>, cwd: string): Promise<boolean> {
  const check = slots[key(tool)];
  if (typeof check !== "function") return false;
  try { return await (check as SubagentCheck)(input, cwd) === true; } catch { return false; }
}
export const setSubagentCheck = (check: SubagentCheck): void => setQuietCheck("subagent", check);
export const subagentCallIsQuiet = (input: Record<string, unknown>, cwd: string): Promise<boolean> => callIsQuiet("subagent", input, cwd);

/** The gate says whether it decides this session's calls now; without one, nothing does. */
export function setGateOn(on: () => boolean): void { slots[GATE] = on; }
export function gateOn(): boolean {
  const on = slots[GATE];
  try { return typeof on === "function" && on() === true; } catch { return false; }
}
