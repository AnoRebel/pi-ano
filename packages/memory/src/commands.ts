import type { MemoryConfig } from "./config.js";
import { describeFinding, doctor } from "./doctor.js";
import { buildBlock } from "./inject.js";
import { mine } from "./mine.js";
import { isUserVerified, maskUnverifiedTargets } from "./safety.js";
import { BUFFER_WINDOW, isKind, projectRoot, type Candidate, type MemoryStore } from "./store.js";

export const SUBCOMMANDS = ["status", "now", "review", "show", "promote", "refuse", "demote", "keep", "supersede", "doctor", "mine", "inject", "prune", "forget", "capture"] as const;

export const USAGE = [
  "/sleep status · now [force] · review · show <id>",
  "/sleep promote <id> [--confirmed-by-user] [--global] [--dry-run] · refuse <id> [reason] · demote <id> [note]",
  "/sleep keep <id> [weeks] · supersede <old> <new> · forget <id>",
  "/sleep doctor [--stale <value>] · mine [--dry-run] · inject [preview] [query] · prune [session] · capture <text>",
].join("\n");

export interface CommandContext {
  store: MemoryStore;
  config: MemoryConfig;
  cwd: string;
  session: string;
}

/** What the extension must do next; text-only verbs are answered here. */
export type CommandOutcome =
  | { kind: "text"; text: string; level?: "info" | "warning" | "error" }
  | { kind: "sleep"; force: boolean; dryRun: boolean }
  | { kind: "review" };

const line = (c: Candidate, width = 88) => `  ${c.id}  ${c.kind.padEnd(10)} ${c.source.padEnd(8)} ${c.text.replace(/\s+/g, " ").slice(0, width)}`;

export function statusText(ctx: CommandContext): string {
  const data = ctx.store.read();
  const buffer = ctx.store.bufferCounts();
  const prov = data.candidates.filter((c) => c.status === "provisional");
  const refused = data.candidates.filter((c) => c.status === "refused");
  const approved = data.memory.filter((m) => m.status === "approved");
  const retracted = data.memory.filter((m) => m.status === "retracted");
  const parked = ctx.store.quarantined();
  const out = [
    `memory ${ctx.config.enabled ? "on" : "off (enable in /settings-hub → Memory)"} · engine ${ctx.config.engine}${ctx.config.engine === "model" ? ` ${ctx.config.model ?? "(none set)"}` : ctx.config.engine === "command" ? ` \`${ctx.config.command}\`` : ""} · triggers ${ctx.config.triggers.join(", ") || "manual"}`,
    `T0 captured    ${buffer.records} records in ${buffer.files} session files${buffer.records > BUFFER_WINDOW ? ` (a pass reads the newest ${BUFFER_WINDOW} per project)` : ""}`,
    `T1 candidates  ${prov.length} provisional, ${refused.length} refused`,
    `   quarantine  ${parked.length} parked (needs your eyes)`,
    `T2 approved    ${approved.length} active, ${retracted.length} retracted · ${ctx.store.root}`,
    `last sleep     ${data.state.last_sleep ?? "never"}${data.state.sleep_count ? ` (${data.state.sleep_count} passes)` : ""}`,
  ];
  const skip = data.state.last_sleep_skip;
  if (skip) out.push(`last attempt   ${data.state.last_sleep_attempt ?? "?"} (${skip.reason}; ${data.state.sleep_skip_count ?? 0} skipped in a row)`);
  if (approved.length) out.push("", "approved (last 5):", ...approved.slice(-5).map((m) => `  ${m.id}  ${m.promoted_at.slice(0, 10)} ${m.source.padEnd(8)} ${m.project ? "" : "[global] "}${m.text.replace(/\s+/g, " ").slice(0, 80)}`));
  if (prov.length) out.push("", "provisional (context only, never directives; /sleep review):", ...prov.slice(-12).map((c) => line(c) + (c.rediscovered ? `  [rediscovered x${c.rediscovered}]` : "")));
  if (refused.length) out.push("", "refused (last 5):", ...refused.slice(-5).map((c) => line(c, 70) + (c.notes ? `  [${c.notes.slice(0, 80)}]` : "")));
  if (parked.length) out.push("", "quarantine (last 5; /sleep forget <id> to drop):", ...parked.slice(-5).map((q) => `  ${q.id}  ${q.reason} :: ${q.text.slice(0, 70)}`));
  return out.join("\n");
}

export function showText(store: MemoryStore, id: string): string {
  const data = store.read();
  const record = data.candidates.find((c) => c.id === id) ?? data.memory.find((m) => m.id === id);
  if (!record) {
    const parked = store.quarantined().find((q) => q.id === id);
    return parked ? `${parked.id} quarantined (${parked.reason}), ${parked.ts}\n${parked.text}` : `no record ${id}`;
  }
  const fields = Object.entries(record).filter(([key, value]) => key !== "text" && value !== "" && value !== undefined && !(Array.isArray(value) && !value.length));
  const out = [...fields.map(([key, value]) => `${key}: ${Array.isArray(value) ? value.join("|") : String(value)}`), "", record.text];
  if (record.event_at) out.push("", `two clocks: recorded ${record.ts.slice(0, 10)}, the described event happened ${record.event_at}`);
  const chain: string[] = [];
  let cursor: Candidate | undefined = data.candidates.find((c) => c.id === id);
  const seen = new Set<string>();
  while (cursor?.supersedes && !seen.has(cursor.supersedes)) { seen.add(cursor.supersedes); chain.unshift(cursor.supersedes); cursor = data.candidates.find((c) => c.id === cursor!.supersedes); }
  chain.push(id);
  cursor = data.candidates.find((c) => c.id === id);
  while (cursor?.superseded_by && !seen.has(cursor.superseded_by)) { seen.add(cursor.superseded_by); chain.push(cursor.superseded_by); cursor = data.candidates.find((c) => c.id === cursor!.superseded_by); }
  if (chain.length > 1) out.push("", `supersede chain (oldest → newest): ${chain.join(" → ")}`);
  if ("trust" in record && !("from" in record) && !isUserVerified(record)) out.push("", `shown to the model as: ${maskUnverifiedTargets(record.text).replace(/\s+/g, " ").slice(0, 200)}`);
  return out.join("\n");
}

export function doctorText(store: MemoryStore, stale?: string): string {
  const findings = doctor(store, stale ? { stale } : {});
  return findings.length ? `${findings.length} finding(s), report only:\n${findings.map((f) => `  ${describeFinding(f)}`).join("\n")}` : "doctor: clean";
}

export function mineText(store: MemoryStore, dryRun: boolean): string {
  const result = mine(store, { dryRun });
  return `mine: ${result.instructions} repeated instruction(s)` +
    (result.added.length ? `\n  ${dryRun ? "" : "added "}${result.added.join("\n  ")}` : "") +
    (result.skipped.length ? `\n  skipped: ${result.skipped.join("\n  skipped: ")}` : "");
}

export function reviewText(store: MemoryStore): string {
  const prov = store.read().candidates.filter((c) => c.status === "provisional");
  if (!prov.length) return "No provisional candidates.";
  return [`${prov.length} provisional candidate(s):`, ...prov.map((c) => line(c, 120)),
    "", "Promote: /sleep promote <id> (preferences from the agent: --confirmed-by-user) · refuse: /sleep refuse <id> [reason] · keep: /sleep keep <id> [weeks]"].join("\n");
}

const take = (args: string[], flag: string): boolean => { const i = args.indexOf(flag); if (i < 0) return false; args.splice(i, 1); return true; };

/** Parses `/sleep …` and runs every verb that is a plain store operation. */
export function runSleepCommand(raw: string, ctx: CommandContext): CommandOutcome {
  const args = raw.trim().split(/\s+/).filter(Boolean);
  const verb = args.shift() ?? "status";
  const text = (value: string, level: "info" | "warning" | "error" = "info"): CommandOutcome => ({ kind: "text", text: value, level });
  const result = (r: { ok: true; value: string } | { ok: false; error: string }) => r.ok ? text(r.value) : text(r.error, "warning");
  const need = (n: number, usage: string) => args.length < n ? text(`usage: /sleep ${usage}`, "warning") : undefined;
  switch (verb) {
    case "status": return text(statusText(ctx));
    case "now": {
      // `now` is a request for a pass, so it skips the gates; `now --dry-run` only reports what the gates say.
      const dryRun = take(args, "--dry-run") || take(args, "dry-run");
      return { kind: "sleep", force: !dryRun, dryRun };
    }
    case "review": return { kind: "review" };
    case "show": return need(1, "show <id>") ?? text(showText(ctx.store, args[0]!));
    case "promote": {
      const confirmed = take(args, "--confirmed-by-user"), global = take(args, "--global"), dryRun = take(args, "--dry-run");
      return need(1, "promote <id> [--confirmed-by-user] [--global]") ?? result(ctx.store.promote(args[0]!, { confirmed, global, dryRun }));
    }
    case "refuse": return need(1, "refuse <id> [reason]") ?? result(ctx.store.refuse(args[0]!, args.slice(1).join(" ")));
    case "demote": return need(1, "demote <id> [note]") ?? result(ctx.store.demote(args[0]!, args.slice(1).join(" ")));
    case "keep": return need(1, "keep <id> [weeks]") ?? result(ctx.store.keep(args[0]!, args[1] ? Number(args[1]) : 8));
    case "supersede": return need(2, "supersede <old> <new>") ?? result(ctx.store.supersede(args[0]!, args[1]!));
    case "forget": return need(1, "forget <id>") ?? result(ctx.store.forget(args[0]!));
    case "doctor": {
      const i = args.indexOf("--stale");
      return text(doctorText(ctx.store, i >= 0 ? args.slice(i + 1).join(" ") : undefined));
    }
    case "mine": return text(mineText(ctx.store, take(args, "--dry-run") || take(args, "dry-run")));
    case "inject": {
      take(args, "preview");
      const full = take(args, "--full");
      const block = buildBlock(ctx.store.read(), {
        project: projectRoot(ctx.cwd), scope: ctx.config.scope, includeProvisional: ctx.config.includeProvisional,
        budget: ctx.config.injectBudget, query: args.join(" "), now: ctx.store.now(), full,
      });
      return text(block.text ? `${block.text}\n\n(${block.text.length} chars, ~${Math.ceil(block.text.length / 4)} tokens; preview only, nothing was stamped)` : "Nothing would be injected for this project.");
    }
    case "prune": {
      const { moved } = ctx.store.pruneBuffer(args[0]);
      return text(`archived ${moved} captured record(s)${args[0] ? ` of session ${args[0]}` : ""}`);
    }
    case "capture": {
      const kindFlag = args.indexOf("--kind");
      const kind = kindFlag >= 0 ? args.splice(kindFlag, 2)[1] : "preference";
      if (!isKind(kind)) return text(`unknown kind ${kind}`, "warning");
      if (!args.length) return text("usage: /sleep capture [--kind fact|preference|procedure|warning] <text>", "warning");
      return result(ctx.store.capture({ text: args.join(" "), kind, source: "user", session: ctx.session, cwd: ctx.cwd, tags: ["command:capture"] }));
    }
    default: return text(`unknown /sleep subcommand: ${verb}\n${USAGE}`, "warning");
  }
}
