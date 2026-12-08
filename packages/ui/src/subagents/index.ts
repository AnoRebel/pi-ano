export type RunState = "queued" | "running" | "done" | "failed" | "stopped" | "unknown";

export interface RunView {
  id: string;
  name: string;
  state: RunState;
  elapsed?: string;
  cost?: string;
  findings?: number;
}

export interface RpcTransport {
  call(method: string, params?: Record<string, unknown>): Promise<unknown>;
}

const STATE_MAP: Record<string, RunState> = {
  queued: "queued",
  pending: "queued",
  running: "running",
  active: "running",
  completed: "done",
  done: "done",
  failed: "failed",
  stopped: "stopped",
};

const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object" ? (value as Record<string, unknown>) : {};

const elapsedLabel = (startedAt: unknown): string | undefined => {
  if (typeof startedAt !== "number" || !Number.isFinite(startedAt)) return undefined;
  const seconds = Math.max(0, Math.floor((Date.now() - startedAt) / 1000));
  const minutes = Math.floor(seconds / 60);
  return minutes > 0 ? `${minutes}m${String(seconds % 60).padStart(2, "0")}s` : `${seconds}s`;
};

/** Tolerant fleet parse: unknown shapes produce no rows rather than invented ones. */
export function parseFleet(reply: unknown): RunView[] {
  const runs = record(record(record(reply).data).asyncSnapshot).runs;
  if (!Array.isArray(runs)) return [];
  const views: RunView[] = [];
  for (const entry of runs) {
    const run = record(entry);
    if (typeof run.id !== "string") continue;
    const usage = record(run.usage);
    const elapsed = elapsedLabel(run.startedAt);
    views.push({
      id: run.id,
      name: typeof run.agent === "string" ? run.agent : typeof run.label === "string" ? run.label : run.id,
      state: STATE_MAP[String(run.state)] ?? "unknown",
      ...(elapsed ? { elapsed } : {}),
      ...(typeof usage.cost === "number" ? { cost: `$${usage.cost.toFixed(2)}` } : {}),
      ...(typeof run.findings === "number" ? { findings: run.findings } : {}),
    });
  }
  return views;
}

export interface SubagentClient {
  available(): boolean;
  ping(): Promise<boolean>;
  fleet(): Promise<RunView[]>;
  transcript(id: string): Promise<string[]>;
  steer(id: string, message: string, mode?: "steer" | "follow_up" | "auto"): Promise<unknown>;
  resume(id: string, message: string): Promise<unknown>;
  interrupt(id: string): Promise<unknown>;
  stop(id: string): Promise<unknown>;
}

export function createSubagentClient(transport: RpcTransport | undefined): SubagentClient {
  let live = false;
  const call = async (method: string, params: Record<string, unknown> = {}): Promise<unknown> => {
    if (!transport) throw new Error("pi-subagents RPC is unavailable");
    return transport.call(method, params);
  };

  return {
    available: () => Boolean(transport),
    async ping() {
      if (!transport) return false;
      try {
        const reply = record(await transport.call("ping", {}));
        live = reply.ok !== false;
      } catch {
        live = false;
      }
      return live;
    },
    async fleet() {
      if (!transport) return [];
      if (!live && !(await this.ping())) return [];
      try {
        return parseFleet(await call("status", { view: "fleet" }));
      } catch {
        return [];
      }
    },
    async transcript(id) {
      if (!live) return [];
      try {
        const reply = record(await call("status", { id, index: 0, view: "transcript" }));
        const lines = record(record(reply.data).transcript).lines;
        if (Array.isArray(lines)) return lines.filter((line): line is string => typeof line === "string");
        if (typeof reply.text === "string") return reply.text.split("\n");
        return [];
      } catch {
        return [];
      }
    },
    async steer(id, message, mode = "steer") {
      return call("steer", { id, message, mode });
    },
    async resume(id, message) {
      return call("resume", { id, message });
    },
    async interrupt(id) {
      return call("interrupt", { id });
    },
    async stop(id) {
      return call("stop", { id });
    },
  };
}

export interface SubagentView {
  readOnly(): boolean;
  steerBox(): boolean;
  fleet(): Promise<RunView[]>;
  open(id: string): Promise<boolean>;
  selected(): string | undefined;
  transcript(): string[];
  steer(message: string): Promise<unknown>;
  resume(message: string): Promise<unknown>;
  stop(): Promise<unknown>;
  back(): void;
}

/** Drill-in state: leaving never stops the run and never touches the main session. */
export function createSubagentView(client: SubagentClient): SubagentView {
  let selected: string | undefined;
  let transcript: string[] = [];
  let readOnly = false;

  const target = (): string => {
    if (!selected) throw new Error("no subagent is open");
    return selected;
  };

  return {
    readOnly: () => readOnly,
    steerBox: () => !readOnly && selected !== undefined,
    async fleet() {
      const runs = await client.fleet();
      readOnly = runs.length === 0 && !(await client.ping());
      return runs;
    },
    async open(id) {
      const ok = await client.ping();
      if (!ok) {
        readOnly = true;
        selected = undefined;
        transcript = [];
        return false;
      }
      readOnly = false;
      selected = id;
      transcript = await client.transcript(id);
      return true;
    },
    selected: () => selected,
    transcript: () => transcript,
    steer: (message) => client.steer(target(), message),
    resume: (message) => client.resume(target(), message),
    stop: () => client.stop(target()),
    back() {
      selected = undefined;
      transcript = [];
    },
  };
}
