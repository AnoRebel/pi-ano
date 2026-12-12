import type { SettingsOwner, SettingsRow, SettingsRowValue } from "@anorebel/pi-ano-shared";
import { ENGINES, TRIGGERS, type MemoryConfig, type Trigger } from "./config.js";
import { COMMAND_PRESETS, splitCommand } from "./engines.js";
import type { MemoryStore } from "./store.js";

export interface MemoryOwnerDeps {
  read(): MemoryConfig;
  /** Absent when memory.json is invalid: every row is then read-only. */
  write?(config: MemoryConfig): void;
  store: MemoryStore;
  sleepNow(): string;
  doctor(): string;
  mine(): string;
}

const TRIGGER_LABELS: Record<Trigger, string> = {
  settled: "After each run (gated)",
  idle: "After idle minutes",
  end: "At session end (runs at the next start)",
  startup: "First start after N hours",
};
const ENGINE_LABELS = { current: "Current model", model: "Specific model", command: "Command (external CLI)" } as const;
const CUSTOM = "custom";

const NUMBERS = {
  "memory:budget": { key: "injectBudget", label: "Injection budget", unit: "chars", min: 0, help: "Characters for the whole memory block in the system prompt; 0 injects nothing. ~4 chars per token." },
  "memory:timeout": { key: "commandTimeoutSec", label: "Command timeout", unit: "s", min: 5, help: "The command is stopped after this long." },
  "memory:idle": { key: "idleMinutes", label: "Idle minutes", unit: "min", min: 1, help: "With the idle trigger: minutes without input after a run." },
  "memory:startup": { key: "startupHours", label: "Startup after", unit: "h", min: 0, help: "With the startup trigger: hours since the last sleep before a session start runs one." },
  "memory:min-records": { key: "minRecords", label: "Min records", unit: "captures", min: 1, help: "A pass needs at least this many captures. Never waived." },
  "memory:interval": { key: "minIntervalHours", label: "Min interval", unit: "h", min: 0, help: "Hours between passes. Doctor urgency can waive it." },
  "memory:urgency": { key: "minUrgency", label: "Doctor urgency", unit: "points", min: 0, help: "Doctor findings worth this many points waive the interval (a growing backlog is 3, a stale candidate 2). 0 turns it off." },
} as const;

export function createMemoryOwner(deps: MemoryOwnerDeps): SettingsOwner {
  const locked = "pi-ano/memory.json is invalid and is not overwritten; fix it, then reopen the hub.";
  return {
    id: "memory",
    title: "Memory",
    tabs: ["memory"],
    rows(): SettingsRow[] {
      const c = deps.read();
      const editable = !!deps.write;
      const row = (r: SettingsRow): SettingsRow => editable || r.kind === "readonly" || r.kind === "action" || r.kind === "handoff"
        ? r : { ...r, kind: "readonly", value: Array.isArray(r.value) ? r.value.join(", ") : r.value, changeHint: locked };
      let data;
      try { data = deps.store.read(); } catch { data = undefined; }
      const counts = data
        ? {
            captured: deps.store.bufferCounts().records,
            provisional: data.candidates.filter((x) => x.status === "provisional").length,
            approved: data.memory.filter((x) => x.status === "approved").length,
            refused: data.candidates.filter((x) => x.status === "refused").length,
            quarantined: deps.store.quarantined().length,
          }
        : undefined;
      const preset = COMMAND_PRESETS.find((p) => p.value === c.command)?.value ?? CUSTOM;
      const G = "Memory", E = "Consolidation", S = "Store", A = "Actions";
      const info = (id: string, label: string, value: string | number, help: string): SettingsRow =>
        ({ id, label, group: S, scope: "Owner", kind: "readonly", value: counts ? value : "store unreadable", help });
      return [
        row({ id: "memory:enabled", label: "Enabled", group: G, scope: "Owner", kind: "toggle", value: c.enabled,
          help: "Off: nothing is captured, injected or consolidated (zero tokens). On: captures your prompts and tool events, and injects approved (and optionally provisional) memory." }),
        row({ id: "memory:scope", label: "Scope", group: G, scope: "Owner", kind: "choice", value: c.scope,
          choices: [{ label: "This project (and global memory)", value: "project" }, { label: "Everything", value: "global" }],
          help: "Which records are injected: those of the current project (git root) plus records promoted as global, or all." }),
        row({ id: "memory:provisional", label: "Include provisional", group: G, scope: "Owner", kind: "toggle", value: c.includeProvisional,
          help: "Also inject unreviewed candidates, marked unverified with concrete targets redacted. Off: only memory you approved." }),
        row({ id: "memory:budget", label: NUMBERS["memory:budget"].label, group: G, scope: "Owner", kind: "number", value: c.injectBudget, min: 0, integer: true, help: NUMBERS["memory:budget"].help }),
        row({ id: "memory:engine", label: "Engine", group: E, scope: "Owner", kind: "choice", value: c.engine,
          choices: ENGINES.map((e) => ({ label: ENGINE_LABELS[e], value: e })),
          help: "Who consolidates captures into candidates: Pi's current model, a specific model, or an external CLI with the prompt on stdin." }),
        row({ id: "memory:model", label: "Model", group: E, scope: "Owner", kind: "model", optional: true, value: c.model ?? "",
          help: "provider/id used by the Specific model engine." }),
        row({ id: "memory:preset", label: "Command preset", group: E, scope: "Owner", kind: "choice", value: preset,
          choices: [...COMMAND_PRESETS.map((p) => ({ label: p.label, value: p.value, description: p.value })), { label: "Custom (edit Command)", value: CUSTOM }],
          help: "Fills Command. The prompt goes on stdin; the reply is read from stdout (JSON or text holding JSON)." }),
        row({ id: "memory:command", label: "Command", group: E, scope: "Owner", kind: "text", value: c.command, placeholder: "claude -p --model haiku",
          validate: (input) => { try { return splitCommand(input).length ? undefined : "enter a command"; } catch (e) { return (e as Error).message; } },
          help: "Split into arguments without a shell (quotes group words; no pipes or variables). Runs in the project directory." }),
        row({ id: "memory:timeout", label: NUMBERS["memory:timeout"].label, group: E, scope: "Owner", kind: "number", value: c.commandTimeoutSec, min: 5, integer: true, help: NUMBERS["memory:timeout"].help }),
        row({ id: "memory:triggers", label: "When to consolidate", group: E, scope: "Owner", kind: "list", value: c.triggers,
          choices: TRIGGERS.map((t) => ({ label: TRIGGER_LABELS[t], value: t })),
          help: "None selected: manual only (/sleep now). Every trigger runs in the background through the gates below, and stops when Pi exits." }),
        ...(["memory:idle", "memory:startup", "memory:min-records", "memory:interval", "memory:urgency"] as const).map((id) =>
          row({ id, label: NUMBERS[id].label, group: E, scope: "Owner", kind: "number", value: c[NUMBERS[id].key], min: NUMBERS[id].min, help: `${NUMBERS[id].help} In ${NUMBERS[id].unit}.` })),
        info("memory:captured", "Captured (T0)", counts?.captured ?? 0, "Observations waiting for the next pass."),
        info("memory:provisional-count", "Provisional (T1)", counts?.provisional ?? 0, "Candidates awaiting your review."),
        info("memory:approved", "Approved (T2)", counts?.approved ?? 0, "Memory you promoted."),
        info("memory:refused", "Refused", counts?.refused ?? 0, "Verdicts on record; a paraphrase of one is refused again."),
        info("memory:quarantined", "Quarantined", counts?.quarantined ?? 0, "Text held out for injection, exfiltration or directive shapes. /sleep status lists it."),
        info("memory:last", "Last sleep", data?.state.last_sleep?.slice(0, 16).replace("T", " ") ?? "never", "When consolidation last ran."),
        { id: "memory:sleep-now", label: "Sleep now", group: A, scope: "Owner", kind: "action", value: "run", help: "Consolidate now in the background, past the gates (one engine call per project with captures)." },
        { id: "memory:doctor", label: "Run doctor", group: A, scope: "Owner", kind: "action", value: "run", help: "Read-only hygiene report: duplicates, contradictions, stale, unused and ignored candidates, backlog." },
        { id: "memory:mine", label: "Mine preferences", group: A, scope: "Owner", kind: "action", value: "run", help: "Turns instructions you typed in two or more sessions into provisional preferences. No model call." },
        { id: "memory:review", label: "Review candidates", group: A, scope: "Owner", kind: "handoff", value: "/sleep review", command: "/sleep review", help: "Promote, refuse or keep each candidate." },
      ];
    },
    set(id: string, value: SettingsRowValue) {
      if (id === "memory:sleep-now") return deps.sleepNow();
      if (id === "memory:doctor") return deps.doctor();
      if (id === "memory:mine") return deps.mine();
      if (!deps.write) throw new Error(locked);
      const c = deps.read();
      const save = (patch: Partial<MemoryConfig>) => { deps.write!({ ...c, ...patch }); return undefined; };
      if (id === "memory:enabled" && typeof value === "boolean") return save({ enabled: value });
      if (id === "memory:provisional" && typeof value === "boolean") return save({ includeProvisional: value });
      if (id === "memory:scope" && (value === "project" || value === "global")) return save({ scope: value });
      if (id === "memory:engine" && (ENGINES as readonly unknown[]).includes(value)) return save({ engine: value as MemoryConfig["engine"] });
      if (id === "memory:model" && typeof value === "string") {
        const { model: _drop, ...rest } = c;
        deps.write({ ...rest, ...(value ? { model: value } : {}) });
        return undefined;
      }
      if (id === "memory:preset" && typeof value === "string") return value === CUSTOM ? "edit the Command row" : save({ command: value });
      if (id === "memory:command" && typeof value === "string") { splitCommand(value); return save({ command: value.trim() }); }
      if (id === "memory:triggers" && Array.isArray(value)) return save({ triggers: value.filter((t): t is Trigger => (TRIGGERS as readonly string[]).includes(t)) });
      if (id in NUMBERS && typeof value === "number" && Number.isFinite(value)) {
        const spec = NUMBERS[id as keyof typeof NUMBERS];
        if (value < spec.min) throw new Error(`must be at least ${spec.min}`);
        return save({ [spec.key]: value } as Partial<MemoryConfig>);
      }
      throw new Error(`${id} cannot be set to that value`);
    },
  };
}
