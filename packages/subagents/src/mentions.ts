/**
 * `@scout-2 check the tests too` in the prompt goes to that sub-agent instead of the agent: a steer
 * while it works, the answer to its pending question, or a resume with the message once it settled.
 * The names come from this session's runs; `@` completion offers them next to Pi's file completion.
 */
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { AutocompleteItem, AutocompleteProvider, AutocompleteSuggestions } from "@earendil-works/pi-tui";
import { isLive, type RunRecord } from "./types.ts";
import { taskTitle } from "./presentation.ts";

export interface MentionTarget {
  enabled(): boolean;
  runs(): RunRecord[];
  /** Display name, e.g. "Scout 2". */
  name(run: RunRecord): string;
  /** Delivers the message; returns what happened ("steered", ...). */
  send(run: RunRecord, message: string): Promise<string>;
}

export const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

/** `@token rest`: the token and the message, or undefined when the text is not a mention with a message. */
export function parseMention(text: string): { token: string; message: string } | undefined {
  const match = /^@([A-Za-z0-9][\w.-]*)[ \t\r\n]+(\S[\s\S]*)$/.exec(text.trim());
  return match ? { token: match[1]!, message: match[2]!.trim() } : undefined;
}

/** The run a token names: a display name (scout-2), an ID or 8+ character prefix, or a template name (its latest run, live first). */
export function findMention(token: string, runs: readonly RunRecord[], name: (run: RunRecord) => string): RunRecord | undefined {
  const wanted = token.toLowerCase();
  const named = runs.find(run => slug(name(run)) === wanted);
  if (named) return named;
  const byId = runs.filter(run => run.id === token || (token.length >= 8 && run.id.startsWith(token)));
  if (byId.length === 1) return byId[0];
  const byAgent = runs.filter(run => slug(run.agent) === wanted);
  return byAgent.filter(run => isLive(run.state)).at(-1) ?? byAgent.at(-1);
}

const MARK = "sub-agent · ";
/** Wraps Pi's provider: at the start of the prompt, `@` also offers this session's sub-agents. File completion is untouched. */
export function mentionProvider(current: AutocompleteProvider, target: () => MentionTarget | undefined): AutocompleteProvider {
  const ours = (item: AutocompleteItem) => item.description?.startsWith(MARK) === true && item.value.startsWith("@");
  return {
    ...(current.triggerCharacters ? { triggerCharacters: current.triggerCharacters } : {}),
    ...(current.shouldTriggerFileCompletion ? { shouldTriggerFileCompletion: current.shouldTriggerFileCompletion.bind(current) } : {}),
    async getSuggestions(lines, cursorLine, cursorCol, options): Promise<AutocompleteSuggestions | null> {
      const theirs = await current.getSuggestions(lines, cursorLine, cursorCol, options);
      const host = target();
      const before = cursorLine === 0 ? (lines[0] ?? "").slice(0, cursorCol) : "";
      const typed = /^@([\w.-]*)$/.exec(before)?.[1]?.toLowerCase();
      if (!host || typed === undefined || !host.enabled()) return theirs;
      const seen = new Set<string>();
      const items: AutocompleteItem[] = [];
      for (const run of [...host.runs()].reverse()) {
        const name = slug(host.name(run));
        if (!name || seen.has(name) || !name.startsWith(typed)) continue;
        seen.add(name);
        items.push({ value: `@${name} `, label: `@${name}`, description: `${MARK}${isLive(run.state) ? run.question ? "needs reply" : "working" : run.state} · ${taskTitle(run.task)}` });
      }
      if (!items.length || (theirs && theirs.prefix !== before)) return theirs;
      return { prefix: before, items: [...items.slice(0, 12), ...theirs?.items ?? []] };
    },
    applyCompletion(lines, cursorLine, cursorCol, item, prefix) {
      if (!ours(item)) return current.applyCompletion(lines, cursorLine, cursorCol, item, prefix);
      const line = lines[cursorLine] ?? "", start = Math.max(0, cursorCol - prefix.length);
      const next = [...lines];
      next[cursorLine] = line.slice(0, start) + item.value + line.slice(cursorCol);
      return { lines: next, cursorLine, cursorCol: start + item.value.length };
    },
  };
}

/** Routes `@name message` prompts and, where the host can stack providers, adds the names to `@` completion. */
export function registerMentions(pi: ExtensionAPI, target: () => MentionTarget | undefined): (ctx: ExtensionContext) => void {
  pi.on("input", async (event, ctx) => {
    const host = target();
    if (!host?.enabled() || event.source === "extension" || event.images?.length) return { action: "continue" as const };
    const mention = parseMention(event.text);
    const run = mention && findMention(mention.token, host.runs(), host.name);
    if (!mention || !run) return { action: "continue" as const };
    const label = host.name(run);
    try { ctx.ui.notify(`${label}: ${await host.send(run, mention.message)}`, "info"); }
    catch (error) { ctx.ui.notify(`${label}: not delivered: ${error instanceof Error ? error.message : String(error)}`, "error"); }
    return { action: "handled" as const };
  });
  const stacked = new WeakSet<object>();
  return ctx => {
    if (ctx.mode !== "tui" || typeof ctx.ui.addAutocompleteProvider !== "function" || stacked.has(ctx.ui)) return;
    stacked.add(ctx.ui);
    try { ctx.ui.addAutocompleteProvider(current => mentionProvider(current, target)); } catch { /* Completion is a convenience. */ }
  };
}
