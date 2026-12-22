import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { SettingsOwner, SettingsRow } from "@anorebel/pi-ano-shared";

const REQUEST = "pi-background-tasks:host:request:v1";
const RESPONSE = "pi-background-tasks:host:response:v1";
const CHANGED = "pi-background-tasks:host:changed:v1";

interface JobView {
  id: string;
  name: string;
  state: string;
  detail?: string;
}

interface Snapshot {
  jobs: JobView[];
  counts: Record<string, number>;
  error?: string;
}

const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object" ? (value as Record<string, unknown>) : {};

/** Background jobs through pi-background-tasks' documented host EventBus v1. */
export function createJobsOwner(pi: Pick<ExtensionAPI, "events">, ctx: ExtensionContext): SettingsOwner & { start(): Promise<void>; dispose(): void } {
  let lease: { leaseId: string; activationId: string } | undefined;
  let sequence = 0;
  let snapshot: Snapshot = { jobs: [], counts: {} };
  let disposed = false;

  const request = async (operation: string, payload: Record<string, unknown> = {}): Promise<Record<string, unknown>> => {
    if (!lease && operation !== "subscribe") throw new Error("jobs service unavailable");
    sequence += 1;
    const request_id = `${Date.now()}-${sequence}`;
    const frame = { schema_version: 1, request_id, operation, payload: lease ? { ...payload, leaseId: lease.leaseId, activationId: lease.activationId, sequence } : payload };
    return new Promise((resolve, reject) => {
      const off = pi.events.on(RESPONSE, (reply: unknown) => {
        const value = record(reply);
        if (value.request_id !== request_id) return;
        off();
        if (value.ok === true) resolve(record(value.result));
        else reject(new Error(String(record(value.error).message ?? value.error)));
      });
      pi.events.emit(REQUEST, frame);
      setTimeout(() => {
        off();
        reject(new Error("jobs service did not answer"));
      }, 2000).unref?.();
    });
  };

  const refresh = async (): Promise<void> => {
    if (disposed || !lease) return;
    try {
      const result = await request("list", { limit: 50 });
      const tasks = Array.isArray(result.tasks) ? result.tasks : [];
      snapshot = {
        counts: record(result.counts) as Record<string, number>,
        jobs: tasks.map((entry) => {
          const view = record(entry);
          const task = record(view.task);
          const id = String(task.id ?? "");
          const state = String(task.state ?? "unknown");
          const name = String(task.name ?? task.description ?? id);
          return { id, name, state, ...(typeof task.command === "string" ? { detail: task.command } : {}) };
        }).filter((job) => job.id),
      };
    } catch (cause) {
      snapshot = { jobs: [], counts: {}, error: cause instanceof Error ? cause.message : String(cause) };
    }
  };

  return {
    id: "jobs",
    title: "Jobs",
    tabs: ["jobs"],
    async start() {
      try {
        const result = await request("subscribe", { clientId: `pi-ano-settings-${ctx.sessionManager.getSessionId().slice(0, 8)}` });
        lease = { leaseId: String(result.leaseId), activationId: String(result.activationId) };
      } catch {
        // The service may not be initialized yet on this tick; capabilities are optional.
      }
      await refresh();
    },
    dispose() {
      disposed = true;
    },
    rows: () => {
      // Without pi-background-tasks the tab belongs to pi-ano's own background jobs (misc).
      if (!lease) return [];
      const refreshRow: SettingsRow = {
        id: "jobs:refresh",
        label: "Refresh",
        group: "Actions",
        scope: "Owner",
        kind: "action",
        value: "refresh",
        choices: [{ label: "Refresh now", value: "refresh" }],
        help: "Re-read the job list.",
      };
      if (snapshot.error) {
        return [
          { id: "jobs:error", label: "Jobs unavailable", group: "Jobs", scope: "Owner", kind: "readonly", value: snapshot.error, help: "pi-background-tasks host API is not answering.", changeHint: "Load pi-background-tasks, then Refresh." },
          refreshRow,
        ];
      }
      const counts = snapshot.counts;
      const running = snapshot.jobs.filter((job) => job.state === "running" || job.state === "started");
      return [
        {
          id: "jobs:summary",
          label: "Background jobs",
          group: "Jobs",
          scope: "Owner",
          kind: "readonly",
          value: snapshot.jobs.length ? `${running.length} running · ${Number(counts.completed ?? 0)} done · ${Number(counts.failed ?? 0)} failed` : "none yet",
          help: "From pi-background-tasks; stop acts on the exact task id.",
          changeHint: "A summary; stop a running job from its row below.",
        },
        refreshRow,
        {
          id: "jobs:stop-all",
          label: "Stop all running",
          group: "Actions",
          scope: "Owner",
          kind: "action",
          value: running.length > 0 ? "stop" : "none",
          choices: running.length > 0 ? [{ label: `Stop ${running.length} jobs`, value: "stop" }] : [],
          help: running.length > 0 ? "Stops exactly the jobs listed now; asks first." : "Nothing is running.",
          ...(running.length > 0 ? {} : { unavailable: "no running jobs" }),
        },
        ...snapshot.jobs.map((job): SettingsRow => {
          const live = job.state === "running" || job.state === "started";
          return live
            ? { id: `jobs:${job.id}`, label: job.name, group: "Jobs", scope: "Owner", kind: "action", value: "stop", choices: [{ label: `Stop · ${job.state}`, value: "stop" }], help: `Stops ${job.id}; asks first.` }
            : { id: `jobs:${job.id}`, label: job.name, group: "Jobs", scope: "Owner", kind: "readonly", value: job.state, help: job.detail ?? job.id, changeHint: `${job.state}: a finished job has nothing to change.` };
        }),
      ];
    },
    confirm(id, value) {
      if (value !== "stop") return undefined;
      if (id === "jobs:stop-all") return { title: "Stop every running job?", message: "Stops exactly the running jobs listed now." };
      const job = snapshot.jobs.find((entry) => `jobs:${entry.id}` === id);
      return { title: `Stop ${job?.name ?? id.slice("jobs:".length)}?`, message: "The job is stopped; its output so far is kept." };
    },
    async set(id, value) {
      if (value !== "stop") {
        if (!lease) await this.start();
        else await refresh();
        return snapshot.error ? undefined : `Jobs refreshed · ${snapshot.jobs.length} listed`;
      }
      try {
        if (id === "jobs:stop-all") {
          const ids = snapshot.jobs.filter((job) => job.state === "running" || job.state === "started").map((job) => job.id);
          if (ids.length > 0) await request("stop_all", { taskIds: ids });
        } else if (id.startsWith("jobs:")) {
          await request("stop", { taskId: id.slice("jobs:".length) });
        }
      } catch {
        // The next refresh shows the surviving state.
      }
      await refresh();
    },
  };
}
