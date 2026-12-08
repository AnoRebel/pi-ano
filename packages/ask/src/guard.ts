import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export const ASK_TOOL_NAMES = ["ask_user_question", "ask_user"] as const;

/** Tool names registered more than once in this session. */
export function findDuplicateAskTools(pi: Pick<ExtensionAPI, "getAllTools">): string[] {
  const counts = new Map<string, number>();
  for (const tool of pi.getAllTools()) {
    if (!(ASK_TOOL_NAMES as readonly string[]).includes(tool.name)) continue;
    counts.set(tool.name, (counts.get(tool.name) ?? 0) + 1);
  }
  return [...counts.entries()].filter(([, count]) => count > 1).map(([name]) => name);
}
