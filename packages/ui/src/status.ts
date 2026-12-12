import { truncateWithMarker } from "@anorebel/pi-ano-shared";

export type SessionActivity = "ready" | "working" | "thinking" | "replying" | "calling" | "running-tools";

export interface ActivitySnapshot {
  state: SessionActivity;
  tools: number;
  /** The tool the model is writing a call to, while `calling`. */
  tool?: string;
}

export interface ActivityModel {
  onAgentStart(): void;
  onThinking(): void;
  onReply(): void;
  /** The model streams a tool call (with codemode, most of a step). */
  onToolCall(name?: string): void;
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
  calling: "Calling",
  "running-tools": "Running tools",
};

/** Event-driven activity: tools win while any run, otherwise the last stream state. */
export function createActivity(): ActivityModel {
  const running = new Set<string>();
  let stream: SessionActivity = "ready";
  let tool: string | undefined;

  const snapshot = (): ActivitySnapshot => ({
    state: running.size > 0 ? "running-tools" : stream,
    tools: running.size,
    ...(running.size === 0 && stream === "calling" && tool ? { tool } : {}),
  });

  return {
    onAgentStart() {
      stream = "working";
      tool = undefined;
    },
    onThinking() {
      stream = "thinking";
      tool = undefined;
    },
    onReply() {
      stream = "replying";
      tool = undefined;
    },
    onToolCall(name) {
      stream = "calling";
      tool = name ?? tool;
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
  const label = snapshot.state === "calling" ? (snapshot.tool ? `Calling ${snapshot.tool}` : "Calling a tool") : LABELS[snapshot.state];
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
