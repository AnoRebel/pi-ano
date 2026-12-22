/**
 * /council: the same question to several models (or agents) in parallel, read-only, then one
 * synthesis. It is a two-step chain, so it shows in the fleet, wakes the agent once, and can run
 * detached like any chain.
 *
 * With a purpose (reason, investigate, research, validate) it runs Fusion-style: the candidates'
 * answers are anonymised (A, B, C…), a blind evaluator scores them against the purpose's criteria,
 * at most one repair round gives the weakest or flagged candidate the critique and one retry, and a
 * merger writes the final answer from the answers and the scores.
 */
import type { Step } from "./workflows.ts";
import type { Task } from "./types.ts";

/** Prices in USD per million tokens, as Pi's model registry reports them. */
export interface Priced { input: number; output: number }
export interface Estimate { usd: number; members: { name: string; usd?: number }[]; unpriced: string[]; stages?: string[] }

export const PURPOSES = ["reason", "investigate", "research", "validate"] as const;
export type Purpose = typeof PURPOSES[number];
/** Fusion options for a council: the purpose preset, the repair round and per-stage models. */
export interface Fusion { purpose: Purpose; repair?: boolean; evaluator?: string; merger?: string; search?: boolean }
/** Carried on the candidates step, so a detached runner or a resumed chain knows what to do. */
export interface FusionStep { purpose: Purpose; repair: boolean; hide: string[] }
/** One anonymised answer. `index` is the candidate's position in the candidates step. */
export interface Answer { label: string; agent: string; index: number; path: string; report: string; repaired?: true }
export interface Evaluation { scores: Record<string, number>; flag?: string; critiques: Record<string, string> }
/** What a Fusion chain keeps between steps (saved with the chain, for resume). */
export interface FusionState extends FusionStep {
  candidates: number;
  answers: Answer[];
  /** Candidates that did not finish; the council went on without them. */
  dropped: string[];
  evaluation?: Evaluation;
  evaluationText?: string;
  evaluationPath?: string;
  /** The evaluation failed or gave no scores. */
  unscored?: true;
  repairing?: string;
  repaired?: string;
  repairFailed?: true;
}
/** The person-facing view on the chain record: who wrote which answer, the scores, the repair. */
export interface FusionView { purpose: Purpose; labels: Record<string, string>; scores?: Record<string, number>; repaired?: string; notes?: string[] }

const MEMBER = `You sit on a council: several models answer the same question independently, then one writes a synthesis.
Answer on your own: give your recommendation, the reasons, the evidence (files you read, with paths), what you are unsure of, and what would change your mind.
Be concrete and brief. You are read-only.`;
const SYNTHESIS = `You write the council's synthesis from the members' answers below.
Give: the recommendation; where members agree; where they disagree and which side the evidence supports; open questions; and a confidence level.
Credit members by name when you use their points. Do not invent agreement.`;

interface Preset { member: string; criteria: string; merge: string }
const PRESETS: Record<Purpose, Preset> = {
  reason: {
    member: "Reason it through from the question. Read files only when the question points at them. Give the answer, the reasoning, the assumptions it rests on, and what would change it.",
    criteria: "correctness, soundness of the reasoning, stated assumptions, usefulness",
    merge: "Give the answer, the reasoning that holds up, the assumptions, open questions and a confidence level.",
  },
  investigate: {
    member: "Investigate the repository: read the code and cite every claim with file paths (and lines where you can). Say what you looked for and could not find. Do not speculate past the evidence.",
    criteria: "accuracy against the code, evidence (paths cited), coverage of the question, no speculation",
    merge: "Give the findings with their file paths, what is still unknown, and a confidence level. Keep only claims the evidence supports.",
  },
  research: {
    member: "Research the question: use web search when you have it, read the pages (not only snippets) and any URLs the question gives, and cite every claim with its link. Note dates when freshness matters. Say what you could not verify.",
    criteria: "source quality and citations, accuracy, recency, disagreements between sources stated",
    merge: "Give the answer with its sources (keep the links), where sources disagree, what is unverified, and a confidence level.",
  },
  validate: {
    member: "Review the work the question describes against its goal and acceptance criteria: read the changed files and their tests. List findings by severity (blocker, major, minor), each with file paths and evidence, and say what you checked. You are advisory: change and run nothing.",
    criteria: "real problems found with evidence, no false positives, the right severity, coverage of the criteria",
    merge: "List every finding the evidence supports, by severity (blocker, major, minor), with file paths, and say which answers found it. Drop findings the evaluation showed to be wrong. End with a verdict: ready, ready with fixes, or not ready.",
  },
};
const candidateRole = (purpose: Purpose, search: boolean) => `You are one of several candidates answering the same question independently; a blind reviewer will score the answers, then one writes the final answer.
${PRESETS[purpose].member}${purpose === "research" && !search ? "\nThere is no web search tool here (it needs @anorebel/pi-ano-search): answer from what you can read and say what you could not verify." : ""}
Answer on your own. Do not name yourself or your model. Be concrete and brief. You are read-only.`;
const evaluatorRole = (purpose: Purpose) => `You are a blind evaluator. The answers below (A, B, C…) were written independently for the question; you do not know who wrote them, and must not guess.
Score each from 0 to 10 against: ${PRESETS[purpose].criteria}. Check important claims where you can (you are read-only).
Then end your reply with one \`\`\`json block:
{"scores": {"A": 7, "B": 4}, "flag": "B", "critiques": {"A": "what is wrong or missing", "B": "..."}}
"flag" names the one answer a retry with your critique would most improve, or null. Be specific in the critiques.`;
const mergerRole = (purpose: Purpose) => `You write the council's final answer from the candidates' answers and the blind evaluation (scores 0–10) below.
Lean on the higher-scored answers and the points the evaluation verified; drop what it found wrong; keep a lower-scored answer's point when the evidence supports it. Do not invent agreement.
${PRESETS[purpose].merge}
Refer to the answers by letter.`;

/** Assumed per member; real runs that read files cost more. */
const OUTPUT_TOKENS = 1500;
/** Assumed for the evaluator's scores and critiques. */
const EVALUATION_TOKENS = 800;
const OVERHEAD_CHARS = 8000;
/** The answers given to the evaluator and the merger share this much; each is clipped to its share. */
const BRIEF_CHARS = 26000;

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
const withModel = (model: string | undefined) => model?.includes("/") ? { model } : {};

/**
 * Plain council — step 1: every member in parallel (models answer as read-only inline roles, agents
 * with their own role); step 2: the synthesis. With `fusion`: candidates, a blind evaluation and a
 * merge; the repair round is added after the evaluation when it asks for one.
 */
export function councilSteps(question: string, members: readonly string[], synthesizer?: string, fusion?: Fusion): Step[] {
  if (!fusion) {
    const tasks = members.map((member, index) => member.includes("/")
      ? { mode: "inspect" as const, role: MEMBER, model: member, name: label(member, index), task: question }
      : { template: member, role: MEMBER, name: label(member, index), task: question });
    return [{ tasks }, { tasks: [{ mode: "inspect", role: SYNTHESIS, name: "council-synthesis", ...withModel(synthesizer),
      task: `Question:\n${question}\n\nMembers' answers:\n{previous}` }] }];
  }
  const { purpose } = fusion, search = Boolean(fusion.search), role = candidateRole(purpose, search);
  const tasks: Task[] = members.map((member, index) => member.includes("/")
    // A research candidate model runs as the researcher agent when web search is installed.
    ? { ...(purpose === "research" && search ? { template: "researcher" } : { mode: "inspect" as const }), role, model: member, name: label(member, index), task: question }
    : { template: member, role, name: label(member, index), task: question });
  // Names the evaluator must not see: the members, and each model's own name.
  const hide = [...new Set(members.flatMap(member => [member, member.split("/").at(-1) ?? member]).filter(name => name.length >= 3))];
  return [
    { tasks, kind: "candidates", fusion: { purpose, repair: Boolean(fusion.repair), hide } },
    { tasks: [{ mode: "inspect", role: evaluatorRole(purpose), name: "council-evaluator", ...withModel(fusion.evaluator ?? synthesizer), task: `Question:\n${question}\n\n{previous}` }], kind: "evaluate" },
    { tasks: [{ mode: "inspect", role: mergerRole(purpose), name: "council-merger", ...withModel(fusion.merger ?? synthesizer), task: `Question:\n${question}\n\n{previous}` }], kind: "merge" },
  ];
}

/** Letters in a random order, so A is not always the first member. */
export function letters(count: number, random = Math.random): string[] {
  const order = Array.from({ length: count }, (_, index) => index);
  for (let index = order.length - 1; index > 0; index--) {
    const other = Math.floor(random() * (index + 1));
    [order[index], order[other]] = [order[other]!, order[index]!];
  }
  return order.map(position => String.fromCharCode(65 + position));
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Removes the members' names from an answer, so the evaluator cannot tell who wrote it. */
export function scrub(report: string, hide: readonly string[]): string {
  let result = report;
  for (const name of [...hide].sort((a, b) => b.length - a.length)) result = result.replace(new RegExp(`(?<![a-z0-9])${escape(name)}(?![a-z0-9])`, "gi"), "[model]");
  return result;
}

/** The answers as the evaluator and merger see them: by letter, names removed, each clipped to its share (no paths, which lead to run records). */
export function anonymised(answers: readonly Answer[], hide: readonly string[]): string {
  const share = Math.floor(BRIEF_CHARS / Math.max(1, answers.length));
  return [...answers].sort((a, b) => a.label.localeCompare(b.label)).map(answer => {
    const text = scrub(answer.report, hide).trim();
    return `### Answer ${answer.label}${answer.repaired ? " (revised after the evaluation)" : ""}\n\n${text.length > share ? `${text.slice(0, share)}\n[clipped]` : text}`;
  }).join("\n\n");
}

/** The evaluator's last JSON block: scores 0–10 by letter, an optional flag and critiques. Undefined when it gave no scores. */
export function parseEvaluation(report: string, labels: readonly string[]): Evaluation | undefined {
  const blocks = [...report.matchAll(/```(?:json)?\s*([\s\S]*?)```/g)];
  for (const block of blocks.reverse()) {
    let value: unknown;
    try { value = JSON.parse(block[1]!); } catch { continue; }
    if (!value || typeof value !== "object" || Array.isArray(value)) continue;
    const raw = value as { scores?: unknown; flag?: unknown; critiques?: unknown };
    if (!raw.scores || typeof raw.scores !== "object") continue;
    const scores: Record<string, number> = {};
    for (const [key, score] of Object.entries(raw.scores as Record<string, unknown>)) {
      const letter = key.trim().replace(/^answer\s+/i, "").toUpperCase();
      if (labels.includes(letter) && typeof score === "number" && Number.isFinite(score)) scores[letter] = Math.max(0, Math.min(10, score));
    }
    if (!Object.keys(scores).length) continue;
    const critiques: Record<string, string> = {};
    if (raw.critiques && typeof raw.critiques === "object") {
      for (const [key, critique] of Object.entries(raw.critiques as Record<string, unknown>)) {
        const letter = key.trim().replace(/^answer\s+/i, "").toUpperCase();
        if (labels.includes(letter) && typeof critique === "string" && critique.trim()) critiques[letter] = critique.trim().slice(0, 4000);
      }
    }
    const flag = typeof raw.flag === "string" ? raw.flag.trim().replace(/^answer\s+/i, "").toUpperCase() : undefined;
    return { scores, critiques, ...(flag && labels.includes(flag) ? { flag } : {}) };
  }
  return undefined;
}

/** Who gets the one repair: the flagged answer, else the lowest-scored one when it scored below the best. */
export function repairTarget(evaluation: Evaluation | undefined): string | undefined {
  if (!evaluation) return undefined;
  if (evaluation.flag) return evaluation.flag;
  const ranked = Object.entries(evaluation.scores).sort(([a, x], [b, y]) => x - y || a.localeCompare(b));
  return ranked.length > 1 && ranked[0]![1] < ranked.at(-1)![1] ? ranked[0]![0] : undefined;
}

/** The repaired candidate's task: its question, its own answer and the critique; one retry. */
export function repairTask(candidate: Task, answer: Answer, critique: string): Task {
  const name = candidate.name ? `${candidate.name.slice(0, 56)}-repair` : undefined;
  return { ...candidate, ...(name ? { name } : {}),
    task: `${candidate.task}\n\n## Your previous answer\n\n${answer.report.slice(0, 12000)}\n\n## A blind reviewer's critique of it\n\n${critique}\n\nAnswer the question again: fix what the critique found, keep what was right, and stay brief.`.slice(0, 32768) };
}

const scoreLine = (evaluation: Evaluation) => Object.entries(evaluation.scores).sort(([a], [b]) => a.localeCompare(b)).map(([letter, score]) => `${letter} ${score}/10`).join(", ");
/** The merger's brief: the answers by letter, then the scores and the evaluation. */
export function mergeBrief(state: FusionState): string {
  const notes = [
    ...(state.dropped.length ? [`${state.dropped.length} candidate${state.dropped.length === 1 ? "" : "s"} did not finish; the council went on without ${state.dropped.length === 1 ? "it" : "them"}.`] : []),
    ...(state.repaired ? [`Answer ${state.repaired} was revised after the evaluation; its score is from before the revision.`] : []),
    ...(state.repairFailed ? ["The repair round failed; the original answer is kept."] : []),
  ];
  const evaluation = state.evaluation
    ? `Scores: ${scoreLine(state.evaluation)}\n\n${scrub(state.evaluationText ?? "", state.hide).trim().slice(0, 12000)}`
    : "The evaluation failed or gave no scores: weigh the answers yourself.";
  return `## Answers\n\n${anonymised(state.answers, state.hide)}\n\n## Blind evaluation\n\n${evaluation}${notes.length ? `\n\n${notes.join("\n")}` : ""}`;
}

/** The chain's stage line, e.g. "candidates 3/3 · evaluated · repairing B". */
export function stageText(state: FusionState | undefined, kind: Step["kind"], settled: number, total: number, failed = false): string {
  if (kind === "candidates" || !state) return `candidates ${settled}/${total}${failed ? " · failed" : ""}`;
  const parts = [`candidates ${state.answers.length}/${state.candidates}`];
  if (kind === "evaluate") parts.push(failed ? "evaluation failed" : "evaluating");
  else parts.push(state.unscored ? "no scores" : "evaluated");
  if (state.repairing && !state.repaired && !state.repairFailed) parts.push(failed && kind === "repair" ? "repair failed" : `repairing ${state.repairing}`);
  else if (state.repaired) parts.push(`repaired ${state.repaired}`);
  else if (state.repairFailed) parts.push("repair failed");
  if (kind === "merge") parts.push(failed ? "merge failed" : settled ? "merged" : "merging");
  return parts.join(" · ");
}

export function fusionView(state: FusionState): FusionView {
  const notes = [...state.dropped.map(agent => `${agent} did not finish`), ...(state.unscored ? ["no scores"] : []), ...(state.repairFailed ? ["repair failed"] : [])];
  return { purpose: state.purpose, labels: Object.fromEntries(state.answers.map(answer => [answer.label, answer.agent])),
    ...(state.evaluation ? { scores: state.evaluation.scores } : {}), ...(state.repaired ? { repaired: state.repaired } : {}), ...(notes.length ? { notes } : {}) };
}

/** A rough price before running: one answer per member and the synthesis (or evaluation, repair and merge), without the files they may read. */
export function estimate(question: string, members: readonly string[], price: (model: string) => Priced | undefined, synthesizer: string | undefined, fusion?: Pick<Fusion, "repair" | "evaluator" | "merger">): Estimate {
  const input = Math.ceil((question.length + OVERHEAD_CHARS) / 4);
  const unpriced = new Set<string>();
  const cost = (model: string | undefined, inputTokens: number, outputTokens: number) => {
    const priced = model ? price(model) : undefined;
    if (!priced) { unpriced.add(model ?? "agent default"); return undefined; }
    return (inputTokens * priced.input + outputTokens * priced.output) / 1e6;
  };
  const modelOf = (member: string) => member.includes("/") ? member : undefined;
  const rows: Estimate["members"] = members.map(member => ({ name: member, usd: cost(modelOf(member), input, OUTPUT_TOKENS) }));
  const answers = members.length * OUTPUT_TOKENS;
  if (!fusion) {
    rows.push({ name: "synthesis", usd: cost(synthesizer, input + answers, OUTPUT_TOKENS) });
    return { usd: rows.reduce((sum, row) => sum + (row.usd ?? 0), 0), members: rows, unpriced: [...unpriced] };
  }
  rows.push({ name: "evaluation", usd: cost(fusion.evaluator ?? synthesizer, input + answers, EVALUATION_TOKENS) });
  if (fusion.repair) {
    // Which answer is repaired is known only after the evaluation: price the dearest member.
    const repairs = members.map(member => cost(modelOf(member), input + OUTPUT_TOKENS + EVALUATION_TOKENS, OUTPUT_TOKENS)).filter((usd): usd is number => usd !== undefined);
    rows.push({ name: "repair", usd: repairs.length ? Math.max(...repairs) : undefined });
  }
  rows.push({ name: "merge", usd: cost(fusion.merger ?? synthesizer, input + answers + EVALUATION_TOKENS, OUTPUT_TOKENS) });
  return { usd: rows.reduce((sum, row) => sum + (row.usd ?? 0), 0), members: rows, unpriced: [...unpriced],
    stages: ["a blind evaluation", ...(fusion.repair ? ["at most one repair"] : []), "a merge"] };
}

export function describeEstimate(value: Estimate): string {
  const total = `≈ $${value.usd.toFixed(value.usd < 1 ? 3 : 2)}`;
  const stages = value.stages ?? ["a synthesis"];
  const parts = [`${value.members.length - stages.length} answers`, ...stages];
  return `${total} for ${parts.slice(0, -1).join(", ")} and ${parts.at(-1)} (one pass each; reading files costs more)${value.unpriced.length ? `; no price known for ${value.unpriced.join(", ")}` : ""}`;
}

const USAGE = "Usage: /council [--reason|--investigate|--research|--validate] [--repair] <question>";
/** `/council --validate --repair <question>`: options first, then the question. `--repair` alone uses reason. */
export function parseCouncilArgs(args: string): { question: string; purpose?: Purpose; repair?: true } {
  let rest = args.trim(), purpose: Purpose | undefined, repair = false;
  for (let match = /^--([a-z-]+)(?:\s+|$)/.exec(rest); match; match = /^--([a-z-]+)(?:\s+|$)/.exec(rest)) {
    const flag = match[1]!;
    if ((PURPOSES as readonly string[]).includes(flag)) {
      if (purpose && purpose !== flag) throw new Error(`Choose one purpose, not --${purpose} and --${flag}`);
      purpose = flag as Purpose;
    } else if (flag === "repair") repair = true;
    else throw new Error(`Unknown option --${flag}. ${USAGE}`);
    rest = rest.slice(match[0].length);
  }
  if (!rest) throw new Error(USAGE);
  return { question: rest, ...(purpose || repair ? { purpose: purpose ?? "reason" } : {}), ...(repair ? { repair: true as const } : {}) };
}
