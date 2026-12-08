import { truncateWithMarker } from "@anorebel/pi-ano-shared";

export type SessionActivity = "ready" | "working" | "thinking" | "replying" | "running-tools";

export interface ActivitySnapshot {
  state: SessionActivity;
  tools: number;
}

export interface ActivityModel {
  onAgentStart(): void;
  onThinking(): void;
  onReply(): void;
  onToolStart(id: string): void;
  onToolEnd(id: string): void;
  onCancel(): void;
  onSettled(): void;
  snapshot(): ActivitySnapshot;
}

const LABELS: Record<SessionActivity, string> = {
  ready: "Ready",
  working: "Working",
  thinking: "Thinking",
  replying: "Replying",
  "running-tools": "Running tools",
};

/** Event-driven activity: tools win while any run, otherwise the last stream state. */
export function createActivity(): ActivityModel {
  const running = new Set<string>();
  let stream: SessionActivity = "ready";

  const snapshot = (): ActivitySnapshot => ({
    state: running.size > 0 ? "running-tools" : stream,
    tools: running.size,
  });

  return {
    onAgentStart() {
      stream = "working";
    },
    onThinking() {
      stream = "thinking";
    },
    onReply() {
      stream = "replying";
    },
    onToolStart(id) {
      running.add(id);
    },
    onToolEnd(id) {
      running.delete(id);
    },
    onCancel() {
      running.clear();
      stream = "ready";
    },
    onSettled() {
      running.clear();
      stream = "ready";
    },
    snapshot,
  };
}

export function renderActivity(snapshot: ActivitySnapshot, width: number): string {
  const label = LABELS[snapshot.state];
  const tools = snapshot.tools > 0 ? ` · ${snapshot.tools} tool${snapshot.tools === 1 ? "" : "s"}` : "";
  return truncateWithMarker(`${label}${tools}`, Math.max(0, width));
}

const BADGES: Record<string, string> = {
  Strict: "guard: Strict",
  "Ask risky": "guard: Ask risky",
  "Allow all (session)": "guard: Allow all",
};

/** Reads the policy published by the gate; it never changes it. */
export function permissionBadge(value: string | undefined): string {
  if (value === undefined || value === "") return "";
  return BADGES[value] ?? "guard: Unknown";
}
