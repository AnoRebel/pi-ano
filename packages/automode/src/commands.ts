// `/automode rules` and `/automode logs`, adapted from pi-automode (MIT, Gagan Devagiri): src/ui.ts
import type { AuditEntry } from "./audit.js";
import type { GateConfig } from "./config.js";
import { escapeOneLine } from "./escape.js";
import { checkPattern, SHELL_SYNTAX, type Rule } from "./gate.js";

export interface RulesUi {
  select(title: string, options: string[]): Promise<string | undefined>;
  input(title: string, placeholder?: string): Promise<string | undefined>;
  confirm(title: string, message: string): Promise<boolean>;
  notify(message: string, type?: "info" | "warning" | "error"): void;
}

export const describeRule = (rule: Rule, index: number): string => `${index + 1}. ${rule.kind} ${rule.match} ${escapeOneLine(rule.pattern, 160)}`;

/** Advice for a rule that is valid but probably not what was meant. Never blocks saving or loading. */
export function ruleWarnings(rule: Rule): string[] {
  const warnings: string[] = [];
  if (rule.kind === "allow" && rule.match === "command") {
    if (SHELL_SYNTAX.test(rule.pattern)) warnings.push(`allow rule "${rule.pattern}" contains shell syntax and can never match: allow rules only match plain commands`);
    if (/^\*/.test(rule.pattern.trim())) warnings.push(`allow rule "${rule.pattern}" starts with * and runs every plain command without asking`);
  }
  if (rule.kind === "allow" && rule.match === "path" && /^\*+$/.test(rule.pattern.trim())) {
    warnings.push(`allow rule "${rule.pattern}" covers every path the gate checks (protected paths still block)`);
  }
  return warnings;
}

/** Parses `add <allow|deny> <command|path> <pattern>` and `remove <n>`; anything else is undefined. */
export function editRules(rules: readonly Rule[], args: string): { rules: Rule[]; message: string } | { error: string } | undefined {
  const add = /^add\s+(allow|deny)\s+(command|path)\s+(.+)$/s.exec(args.trim());
  if (add) {
    const rule: Rule = { kind: add[1] as Rule["kind"], match: add[2] as Rule["match"], pattern: add[3]!.trim() };
    try {
      checkPattern(rule.pattern);
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) };
    }
    return { rules: [...rules, rule], message: [`Added ${describeRule(rule, rules.length)}`, ...ruleWarnings(rule)].join("\n") };
  }
  const remove = /^(?:remove|rm|delete)\s+(\d+)$/.exec(args.trim());
  if (remove) {
    const index = Number(remove[1]) - 1;
    if (index < 0 || index >= rules.length) return { error: `no rule ${remove[1]}` };
    return { rules: rules.filter((_, i) => i !== index), message: `Removed ${describeRule(rules[index]!, index)}` };
  }
  return undefined;
}

/** The interactive rules editor. Returns the new rule list, or undefined when nothing changed. */
export async function rulesDialog(ui: RulesUi, config: GateConfig): Promise<Rule[] | undefined> {
  let rules = [...config.rules];
  let changed = false;
  for (;;) {
    const choices = [...rules.map(describeRule), "Add rule…", changed ? "Save" : "Close"];
    const picked = await ui.select(`Automode rules · deny wins, then protected paths, then allow`, choices);
    if (picked === undefined) return undefined;
    if (picked === "Save") return rules;
    if (picked === "Close") return undefined;
    if (picked === "Add rule…") {
      const kind = await ui.select("Kind", ["deny", "allow"]);
      if (!kind) continue;
      const match = await ui.select("Match", ["command", "path"]);
      if (!match) continue;
      const pattern = await ui.input(`${kind} ${match} pattern (* and ? are wildcards)`, match === "command" ? "git status" : "src/**");
      if (!pattern?.trim()) continue;
      const result = editRules(rules, `add ${kind} ${match} ${pattern}`);
      if (!result || "error" in result) {
        ui.notify(result ? result.error : "invalid rule", "error");
        continue;
      }
      const warnings = ruleWarnings(result.rules.at(-1)!);
      if (warnings.length && !(await ui.confirm("Add this rule?", warnings.join("\n")))) continue;
      rules = result.rules;
      changed = true;
      continue;
    }
    const index = choices.indexOf(picked);
    if (index < 0 || index >= rules.length) continue;
    const rule = rules[index]!;
    const action = await ui.select(describeRule(rule, index), ["Delete", rule.kind === "allow" ? "Make it deny" : "Make it allow", "Back"]);
    if (action === "Delete") {
      rules = rules.filter((_, i) => i !== index);
      changed = true;
    } else if (action === "Make it deny" || action === "Make it allow") {
      const flipped: Rule = { ...rule, kind: rule.kind === "allow" ? "deny" : "allow" };
      const warnings = ruleWarnings(flipped);
      if (warnings.length && !(await ui.confirm("Change this rule?", warnings.join("\n")))) continue;
      rules = rules.map((entry, i) => (i === index ? flipped : entry));
      changed = true;
    }
  }
}

/** One escaped line per decision, newest first. */
export function formatLog(entries: readonly AuditEntry[], limit = 200): string[] {
  return entries
    .slice(-limit)
    .reverse()
    .map((entry) => {
      const time = new Date(entry.at).toISOString().replace("T", " ").slice(0, 19);
      const target = entry.target ? ` ${escapeOneLine(entry.target, 120)}` : "";
      return `${time} ${entry.action.padEnd(5)} ${escapeOneLine(entry.tool, 40)}${target} · ${escapeOneLine(entry.reason, 160)}`;
    });
}
