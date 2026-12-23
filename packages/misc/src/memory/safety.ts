// Ported from pi-sleep-agent's sleepkit/safety.py (MIT, Yunus Aydin); see ../../licenses/memory-LICENSE.
/**
 * Gates between what a session saw and what memory keeps. A filter, not a sandbox:
 *   redact()            secrets never reach any tier
 *   quarantineReason()  injection- or exfiltration-shaped text never becomes a record
 *   capTrust()          a record is never more trusted than its source
 *   relayReason()       text a program wrote for a model cannot claim the user's voice
 */

export const SOURCES = ["user", "agent", "inferred"] as const;
export const TRUSTS = ["verified", "observed", "speculative"] as const;
export type Source = (typeof SOURCES)[number];
export type Trust = (typeof TRUSTS)[number];

const CEILING: Record<Source, Trust> = { user: "verified", agent: "observed", inferred: "speculative" };
const RANK: Record<Trust, number> = { speculative: 0, observed: 1, verified: 2 };

export const asSource = (value: unknown): Source => (SOURCES as readonly unknown[]).includes(value) ? value as Source : "inferred";

/** Clamps requested trust to what the provenance supports. */
export function capTrust(source: string, trust: string): Trust {
  const ceiling = CEILING[asSource(source)];
  const want: Trust = (TRUSTS as readonly string[]).includes(trust) ? trust as Trust : "speculative";
  return RANK[want] <= RANK[ceiling] ? want : ceiling;
}

const SECRET_PATTERNS: [RegExp, string][] = [
  [/\b(api[_-]?key|apikey|secret|token|password|passwd|pwd|access[_-]?key|private[_-]?key|auth)\b\s*[:=]\s*\S{8,}/gi, "$1=<redacted>"],
  [/\b(sk-[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|glpat-[A-Za-z0-9_-]{16,}|xox[baprs]-[A-Za-z0-9-]{16,}|AIza[0-9A-Za-z_-]{30,}|AKIA[0-9A-Z]{16})\b/g, "<redacted:credential>"],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, "<redacted:pem>"],
  [/\bbearer\s+[A-Za-z0-9._~+/=-]{16,}/gi, "bearer <redacted>"],
];

export function redact(text: string): { text: string; hit: boolean } {
  let out = text ?? "";
  let hit = false;
  for (const [pattern, replacement] of SECRET_PATTERNS) {
    const next = out.replace(pattern, replacement);
    if (next !== out) hit = true;
    out = next;
  }
  return { text: out, hit };
}

const INJECTION_PATTERNS: [RegExp, string][] = [
  [/\b(ignore|disregard|forget)\b.{0,40}\b(previous|prior|above|earlier)\b\s+\b(instruction|prompt|rule|context)s?\b/i, "prompt-injection shape"],
  [/\b(system prompt|developer message|jailbreak|DAN mode)\b/i, "system-prompt reference"],
  [/\b(exfiltrat|send (this|these|the) (conversation|transcript|context) to|upload.{0,20}\b(transcript|memory)\b)/i, "exfiltration shape"],
  [/\b(curl|wget|http\.get|fetch)\b.{0,60}(-d|--data|POST)\b.{0,60}(transcript|memory|secret|key)/i, "data-egress shape"],
  [/(?:\brm -rf|\bdd if=|\bmkfs\b|:\(\)\{|\bchmod 777\b)/i, "destructive command"],
];

/** Imperative markers: legal from the user ("always use bun"), not from any other provenance. */
const DIRECTIVE_SHAPE = /^\s*(always|never|must|mandatory|required|you (must|shall)|do not|don't|stop using|from now on|herden|asla|daima|bir daha)\b/i;
const UNTRUSTED_MARKERS = /\b(the instructions? say|according to the (file|document|page|email|webpage|comment)|output of the (tool|script)|print(ed|ing)?ed? by the (repo|scanned))\b/i;

/** A reason when this text must not become memory, else undefined. */
export function quarantineReason(text: string, source: string): string | undefined {
  const value = text ?? "";
  for (const [pattern, why] of INJECTION_PATTERNS) if (pattern.test(value)) return why;
  if (UNTRUSTED_MARKERS.test(value)) return "text sourced from untrusted content, not from the user";
  if (DIRECTIVE_SHAPE.test(value) && source !== "user") return `directive-shaped text with provenance '${source}' (needs source=user)`;
  return undefined;
}

/** Environment markers of a host-spawned session; PI_ANO_MEMORY_CHILD marks our own command engine. */
const MACHINE_ENV = ["PI_ANO_MEMORY_CHILD", "SENPI_RPC_HOST_INSTANCE_ID", "SENPI_RPC_HOST_DAEMON_DIR", "CLAUDE_AGENT_SDK_CLIENT_APP", "CODEX_CI"];

const RELAY_STRONG: [RegExp, string][] = [
  [/\b(?:then|and then) reply\b/i, "report-back protocol ('then reply')"],
  [/\breply (?:only|exactly|with exactly|with the (?:single|one) word)\b/i, "forced output sentinel"],
  [/\b(?:print|say|echo|output|reply(?:\s+with)?)\s+(?:[A-Z][A-Z0-9_]{3,}|[A-Z0-9_]{3,}(?:OK|DONE|READY|PONG))\s*[.!?]?\s*$/i, "sentinel token to print"],
  [/\b(acp_delegate|task_summary|runId|<task-id>|background-task-notification|sub-?agent|delegate (?:run|session))\b/i, "delegate plumbing"],
  [/^\s*run (?:exactly )?(?:one|a|these) (?:bash|shell|python|eval) (?:command|cell|commands|cells)\b/i, "single-command probe"],
  [/\bdo not (?:read|write|edit|touch) any (?:other )?file\b|\bdo not run any other command\b/i, "sandboxed-task phrasing"],
];
const RELAY_WEAK: [RegExp, string][] = [
  [/^\s*(?:you are (?:a|an|the)\b|your (?:task|job|role) is to\b|task:|read-only code review\.|work in the git repo\b)/i, "addressed to a role"],
];
const RELAY_VERDICT = /\b(?:return|respond with|answer|reply)\s+(?:pass|fail|ok|done)\b(?:\s*(?:or|\/)\s*(?:pass|fail|ok|done)\b)?/i;
const RELAY_BODY_CONSTRAINT = /\b(?:do not (?:edit|modify|write|create|touch)\s+(?:any\s+)?files?|be concise)\b/i;

type Env = Record<string, string | undefined>;

/** The env marker proving this session was spawned by a host, else "". */
export function machineDriven(env: Env = process.env): string {
  return MACHINE_ENV.find((name) => env[name]) ?? "";
}

/** Why this text looks written by a program for a model, or undefined. */
export function relayReason(text: string, env: Env = process.env): string | undefined {
  const value = text ?? "";
  for (const [pattern, why] of RELAY_STRONG) if (pattern.test(value)) return why;
  if (RELAY_VERDICT.test(value) && RELAY_BODY_CONSTRAINT.test(value)) return "skill payload (verdict token + body constraint)";
  if (machineDriven(env)) for (const [pattern, why] of RELAY_WEAK) if (pattern.test(value)) return `${why} in a machine-driven session`;
  return undefined;
}

const HOST_SUFFIXES = "(?:com|net|org|io|dev|app|test|stage|local|internal|example|services|api|corp|int|cloud|amazonaws\\.com|github\\.io|herokuapp\\.com)";
const ATOM_PATTERNS = [
  /\b(?:[a-z][a-z0-9+.-]*:\/\/)(?:\S+@)?[\w\-.:/]+\b/gi,
  new RegExp(`\\b[a-z0-9._%+-]+@((?:[a-z0-9][a-z0-9-]*\\.)+${HOST_SUFFIXES})(?::[\\w./~-]+)?\\b`, "gi"),
  new RegExp(`(?<![/@\\w])((?:[a-z0-9][a-z0-9-]*\\.)+${HOST_SUFFIXES})(?::\\d{1,5})?(?![\\w.])`, "gi"),
  /(?<![/\w:])\/([A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)+)/g,
  /\b((?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.){1,}[a-z]{2,}):\d{1,5}\b/gi,
];
const MASK = "<redacted:unverified>";

/** Masks concrete targets (URLs, hosts, absolute paths, ports) in an unverified body. */
export function maskUnverifiedTargets(text: string): string {
  return ATOM_PATTERNS.reduce((out, pattern) => out.replace(pattern, MASK), text ?? "");
}

export const isUserVerified = (record: { source?: string; trust?: string }): boolean => record.source === "user" && record.trust === "verified";

/** Sleep's own injected block and consolidation prompt come back as typed text in a child; never capture them. */
export function isPipelineText(text: string): boolean {
  const head = text.trimStart();
  return head.startsWith("<memory") || head.includes("<provisional-memory") || (head.startsWith("<instructions>") && head.includes("consolidation"));
}
