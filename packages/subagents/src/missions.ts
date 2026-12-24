/**
 * Missions: a goal driven to completion by a resumable chain. A planner turns the goal into steps
 * (each checked by an acceptance review that can send it back, up to `loops` times); every finished
 * step is a checkpoint saved to disk, so a mission continues where it stopped after a pause, a
 * failure or Pi quitting. The mission file only names the goal and where its chain state lives.
 */
import { randomUUID } from "node:crypto";
import { readdirSync, rmSync } from "node:fs";
import path from "node:path";
import { atomicWrite, readJson } from "./detached.ts";
import { MAX_PLAN, type ChainRecord, type ChainState, type Gate, type Step } from "./workflows.ts";

export interface Mission {
  version: 1;
  id: string;
  title: string;
  goal: string;
  project: string;
  cwd: string;
  createdAt: string;
  /** Where the mission's chain state is saved (its checkpoints). */
  chainFile: string;
  chainId: string;
  /** Set when a detached runner drives it. */
  runner?: string;
}
export interface MissionView { id: string; title: string; state: ChainRecord["state"] | "unknown"; step: number; steps: number; verdict?: string; error?: string; runner?: string; chain: string }

export const MISSION_GATE: Gate = { template: "reviewer", loops: 2 };
export const missionsRoot = (agentDir: string) => path.join(agentDir, "pi-ano", "subagents", "missions");

export function planStep(goal: string, agents = ""): Step {
  return { kind: "plan", tasks: [{ template: "planner", task: `Plan how to reach this goal:\n\n${goal}\n\n`
    + `Inspect the code first. Break the work into 1–${MAX_PLAN} ordered steps that one sub-agent can each do and verify on its own. `
    + "Pick an agent per step: scout (find things out), worker (change code and verify it), researcher (web research), reviewer (review). "
    + "Each step's task is a self-contained brief: exact files, what to change, and the check that proves it (a command and its expected result)."
    + `${agents}\n\n`
    + "End your reply with the plan as a JSON list in a ```json block: [{\"task\": \"…\", \"template\": \"worker\"}]." }] };
}

export function saveMission(agentDir: string, mission: Mission): void { atomicWrite(path.join(missionsRoot(agentDir), `${mission.id}.json`), mission); }
export function newMission(fields: Omit<Mission, "version" | "id" | "createdAt">): Mission {
  return { version: 1, id: randomUUID(), createdAt: new Date().toISOString(), ...fields };
}
export function listMissions(agentDir: string, project?: string): Mission[] {
  let names: string[];
  try { names = readdirSync(missionsRoot(agentDir)); } catch { return []; }
  return names.filter(name => /^[a-f0-9-]{36}\.json$/.test(name))
    .map(name => readJson<Mission>(path.join(missionsRoot(agentDir), name)))
    .filter((mission): mission is Mission => mission?.version === 1 && (!project || mission.project === project))
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
}
export function removeMission(agentDir: string, mission: Mission): void {
  rmSync(path.join(missionsRoot(agentDir), `${mission.id}.json`), { force: true });
  rmSync(mission.chainFile, { force: true });
}
/** A mission's progress: the live chain when given, else its last checkpoint on disk. */
export function viewMission(mission: Mission, live?: ChainRecord): MissionView {
  const record = live ?? readJson<ChainState>(mission.chainFile)?.record;
  return {
    id: mission.id, title: mission.title, chain: mission.chainId, state: record?.state ?? "unknown", step: record?.step ?? 0, steps: record?.steps ?? 0,
    ...(record?.verdict ? { verdict: record.verdict } : {}), ...(record?.error ? { error: record.error } : {}), ...(mission.runner ? { runner: mission.runner } : {}),
  };
}
