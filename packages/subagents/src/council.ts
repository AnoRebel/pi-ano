/**
 * /council: the same question to several models (or agents) in parallel, read-only, then one
 * synthesis. It is a two-step chain, so it shows in the fleet, wakes the agent once, and can run
 * detached like any chain.
 */
import type { Step } from "./workflows.ts";

/** Prices in USD per million tokens, as Pi's model registry reports them. */
export interface Priced { input: number; output: number }
export interface Estimate { usd: number; members: { name: string; usd?: number }[]; unpriced: string[] }

const MEMBER = `You sit on a council: several models answer the same question independently, then one writes a synthesis.
Answer on your own: give your recommendation, the reasons, the evidence (files you read, with paths), what you are unsure of, and what would change your mind.
Be concrete and brief. You are read-only.`;
const SYNTHESIS = `You write the council's synthesis from the members' answers below.
Give: the recommendation; where members agree; where they disagree and which side the evidence supports; open questions; and a confidence level.
Credit members by name when you use their points. Do not invent agreement.`;
/** Assumed per member; real runs that read files cost more. */
const OUTPUT_TOKENS = 1500;
const OVERHEAD_CHARS = 8000;

/** Who sits on the council: configured members, else the session's scoped models; at least two. */
export function councilMembers(configured: readonly string[], scoped: readonly string[]): string[] {
  const members = configured.length ? [...configured] : [...new Set(scoped)];
  if (members.length < 2) {
    throw new Error("A council needs at least two members: set council.members in pi-ano/subagents.json (provider/model or agent names), or scope two or more models (pi --models, Ctrl+P)");
  }
  if (members.length > 4) throw new Error(`A council has at most 4 members (they answer in one parallel step); ${members.length} are configured`);
  return members;
}

const label = (member: string, index: number) => `council-${index + 1}-${(member.split("/").at(-1) ?? member).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "member"}`;

/** Step 1: every member in parallel (models answer as read-only inline roles, agents with their own role); step 2: the synthesis. */
export function councilSteps(question: string, members: readonly string[], synthesizer?: string): Step[] {
  const tasks = members.map((member, index) => member.includes("/")
    ? { mode: "inspect" as const, role: MEMBER, model: member, name: label(member, index), task: question }
    : { template: member, role: MEMBER, name: label(member, index), task: question });
  return [{ tasks }, { tasks: [{ mode: "inspect", role: SYNTHESIS, name: "council-synthesis", ...(synthesizer?.includes("/") ? { model: synthesizer } : {}),
    task: `Question:\n${question}\n\nMembers' answers:\n{previous}` }] }];
}

/** A rough price before running: one answer per member and the synthesis, without the files they may read. */
export function estimate(question: string, members: readonly string[], price: (model: string) => Priced | undefined, synthesizer: string | undefined): Estimate {
  const input = Math.ceil((question.length + OVERHEAD_CHARS) / 4);
  const unpriced: string[] = [];
  const cost = (model: string | undefined, inputTokens: number, outputTokens: number) => {
    const priced = model ? price(model) : undefined;
    if (!priced) { unpriced.push(model ?? "agent default"); return undefined; }
    return (inputTokens * priced.input + outputTokens * priced.output) / 1e6;
  };
  const rows = members.map(member => ({ name: member, usd: cost(member.includes("/") ? member : undefined, input, OUTPUT_TOKENS) }));
  rows.push({ name: "synthesis", usd: cost(synthesizer, input + members.length * OUTPUT_TOKENS, OUTPUT_TOKENS) });
  return { usd: rows.reduce((sum, row) => sum + (row.usd ?? 0), 0), members: rows, unpriced };
}

export function describeEstimate(value: Estimate): string {
  const total = `≈ $${value.usd.toFixed(value.usd < 1 ? 3 : 2)}`;
  return `${total} for ${value.members.length - 1} answers and a synthesis (one pass each; reading files costs more)${value.unpriced.length ? `; no price known for ${value.unpriced.join(", ")}` : ""}`;
}
