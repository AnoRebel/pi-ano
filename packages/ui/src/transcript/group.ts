import { truncateWithMarker } from "@anorebel/pi-ano-shared";

export interface ToolCallPatch {
  status: "done" | "failed";
  durationMs?: number;
  exitCode?: number;
  errorLine?: string;
  edits?: { added: number; removed: number };
  output?: string;
  outputLines?: number;
  outputLimit?: number;
}

export interface ToolCallRecord {
  id: string;
  name: string;
  status: "running" | "done" | "failed";
  durationMs?: number;
  exitCode?: number;
  errorLine?: string;
  edits?: { added: number; removed: number };
  output?: string;
  outputLines?: number;
  outputLimit?: number;
}

export interface ToolGroup {
  id: string;
  calls: ToolCallRecord[];
  collapsed: boolean;
  summary: string;
  durationMs: number;
  failures: number;
}

export interface Transcript {
  start(call: { id: string; name: string }): void;
  finish(id: string, patch: ToolCallPatch): void;
  breakGroup(): void;
  groups(): ToolGroup[];
  toggle(groupId: string): void;
  toggleCall(id: string): void;
  scrollCall(id: string, delta: number): void;
  render(width: number): string[];
}

const seconds = (ms: number): string => (ms < 1000 ? `${ms}ms` : `${(ms / 1000).toFixed(1)}s`);
const OUTPUT_PREVIEW = 10;

/** Groups consecutive tool calls and keeps expansion/scroll state for each call. */
export function createTranscript(): Transcript {
  const groups: ToolGroup[] = [];
  const calls = new Map<string, ToolCallRecord>();
  const state = new Map<string, { expanded: boolean; scroll: number }>();
  let current: ToolGroup | undefined;

  const ensure = (id: string): { expanded: boolean; scroll: number } => {
    const existing = state.get(id);
    if (existing) return existing;
    const created = { expanded: false, scroll: 0 };
    state.set(id, created);
    return created;
  };

  const summarize = (group: ToolGroup): void => {
    const durationMs = group.calls.reduce((total, call) => total + (call.durationMs ?? 0), 0);
    const failures = group.calls.filter((call) => call.status === "failed").length;
    const added = group.calls.reduce((total, call) => total + (call.edits?.added ?? 0), 0);
    const removed = group.calls.reduce((total, call) => total + (call.edits?.removed ?? 0), 0);
    const parts = [`${group.calls.length} tool call${group.calls.length === 1 ? "" : "s"}`];
    if (durationMs > 0) parts.push(seconds(durationMs));
    if (failures > 0) parts.push(`${failures} failed`);
    if (added > 0 || removed > 0) parts.push(`+${added} −${removed}`);
    group.summary = parts.join(" · ");
    group.durationMs = durationMs;
    group.failures = failures;
  };

  return {
    start(call) {
      if (!current) {
        current = { id: `group-${groups.length + 1}`, calls: [], collapsed: true, summary: "", durationMs: 0, failures: 0 };
        groups.push(current);
      }
      const record: ToolCallRecord = { id: call.id, name: call.name, status: "running" };
      current.calls.push(record);
      calls.set(call.id, record);
      ensure(call.id);
      summarize(current);
    },
    finish(id, patch) {
      const record = calls.get(id);
      if (!record) return;
      Object.assign(record, patch, { status: patch.status });
      const group = groups.find((entry) => entry.calls.includes(record));
      if (group) summarize(group);
    },
    breakGroup() {
      current = undefined;
    },
    groups() {
      return groups;
    },
    toggle(groupId) {
      const group = groups.find((entry) => entry.id === groupId);
      if (group) group.collapsed = !group.collapsed;
    },
    toggleCall(id) {
      const entry = ensure(id);
      entry.expanded = !entry.expanded;
      entry.scroll = 0;
    },
    scrollCall(id, delta) {
      const entry = ensure(id);
      const record = calls.get(id);
      const limit = Math.max(0, (record?.outputLines ?? record?.output?.split("\n").length ?? 0) - (record?.outputLimit ?? OUTPUT_PREVIEW));
      entry.scroll = Math.max(0, Math.min(limit, entry.scroll + delta));
    },
    render(width) {
      const lines: string[] = [];
      for (const group of groups) {
        lines.push(truncateWithMarker(`${group.collapsed ? "▸" : "▾"} ${group.summary}`, width));
        if (group.collapsed) continue;
        for (const call of group.calls) {
          const icon = call.status === "failed" ? "✕" : call.status === "running" ? "◐" : "✓";
          const timing = call.durationMs ? ` ${seconds(call.durationMs)}` : "";
          const exit = call.status === "failed" && call.exitCode !== undefined ? ` · exit ${call.exitCode}` : "";
          lines.push(truncateWithMarker(`  ${icon} ${call.name}${timing}${exit}`, width));
          if (call.status === "failed" && call.errorLine) {
            lines.push(truncateWithMarker(`    ${call.errorLine}`, width));
          }

          const entry = ensure(call.id);
          const totalLines = call.outputLines ?? call.output?.split("\n").length ?? 0;
          if (totalLines > 0) {
            if (!entry.expanded) {
              lines.push(truncateWithMarker(`    … ${totalLines} lines · expand`, width));
            } else {
              const limit = call.outputLimit ?? OUTPUT_PREVIEW;
              const rows = (call.output ?? "").split("\n").slice(entry.scroll, entry.scroll + limit);
              for (const row of rows) lines.push(truncateWithMarker(`    ${row}`, width));
              if (totalLines > limit) lines.push(truncateWithMarker(`    … ${totalLines} lines · scroll`, width));
            }
          }
        }
      }
      return lines;
    },
  };
}
