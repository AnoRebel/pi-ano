import { truncateWithMarker } from "@anorebel/pi-ano-shared";

export interface DiffLine {
  kind: "add" | "del" | "context" | "header";
  text: string;
}

export interface ParsedDiff {
  lines: DiffLine[];
  added: number;
  removed: number;
}

export function parseDiff(diff: string): ParsedDiff {
  const lines: DiffLine[] = [];
  let added = 0;
  let removed = 0;
  for (const raw of diff.split("\n")) {
    if (raw.startsWith("+++") || raw.startsWith("---") || raw.startsWith("@@")) {
      lines.push({ kind: "header", text: raw });
    } else if (raw.startsWith("+")) {
      added += 1;
      lines.push({ kind: "add", text: raw.slice(1) });
    } else if (raw.startsWith("-")) {
      removed += 1;
      lines.push({ kind: "del", text: raw.slice(1) });
    } else {
      lines.push({ kind: "context", text: raw });
    }
  }
  return { lines, added, removed };
}

export interface DiffCard {
  file: string;
  diff: string;
  added: number;
  removed: number;
}

/** Bounded preview; expansion shows every line. Colors are applied by the caller's theme. */
export function renderDiffCard(card: DiffCard, width: number, previewLines = 16, expanded = false): string[] {
  const parsed = parseDiff(card.diff);
  const header = `▾ edit ${card.file} · +${card.added} −${card.removed}`;
  const lines = [truncateWithMarker(header, width)];
  const body = expanded ? parsed.lines : parsed.lines.slice(0, Math.max(1, previewLines));
  for (const line of body) {
    const marker = line.kind === "add" ? "+" : line.kind === "del" ? "-" : " ";
    lines.push(truncateWithMarker(`${marker}${line.text}`, width));
  }
  if (!expanded && parsed.lines.length > previewLines) {
    lines.push(truncateWithMarker(`… full diff ${parsed.lines.length} lines`, width));
  }
  return lines;
}
