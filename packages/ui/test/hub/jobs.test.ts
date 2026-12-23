import { expect, test } from "bun:test";
import { createJobsOwner } from "../../src/hub/owners/jobs";

function fakeBus() {
  const handlers = new Map<string, Function[]>();
  const events = {
    on(name: string, handler: Function) {
      handlers.set(name, [...(handlers.get(name) ?? []), handler]);
      return () => { handlers.set(name, (handlers.get(name) ?? []).filter((h) => h !== handler)); };
    },
    emit(name: string, payload: any) {
      for (const handler of handlers.get(name) ?? []) handler(payload);
    },
  };
  events.on("pi-background-tasks:host:request:v1", (req: any) => {
    const reply = (result: unknown) => events.emit("pi-background-tasks:host:response:v1", { schema_version: 1, request_id: req.request_id, operation: req.operation, ok: true, result });
    if (req.operation === "subscribe") return reply({ leaseId: "l1", activationId: "a1" });
    if (req.operation === "list") return reply({ counts: { running: 1, completed: 2 }, tasks: [{ task: { id: "t1", name: "dev server", state: "running" } }, { task: { id: "t2", name: "tests", state: "completed" } }] });
    if (req.operation === "stop") return reply({ stopped: true });
    if (req.operation === "stop_all") return reply({ outcomes: [] });
    return reply({});
  });
  return events;
}

const ctx = { sessionManager: { getSessionId: () => "session-1" } } as any;

test("jobs owner lists tasks and stops an exact id", async () => {
  const events = fakeBus();
  const owner = createJobsOwner({ events } as any, ctx);
  await owner.start();
  const rows = owner.rows();
  expect(rows.find((row) => row.id === "jobs:summary")?.value).toContain("1 running");
  expect(rows.find((row) => row.id === "jobs:t1")?.kind).toBe("action");
  expect(rows.find((row) => row.id === "jobs:t2")?.kind).toBe("readonly");
  expect(owner.confirm?.("jobs:t1", "stop")?.title).toContain("dev server");
  const stopped: string[] = [];
  events.on("pi-background-tasks:host:request:v1", (req: any) => { if (req.operation === "stop") stopped.push(req.payload.taskId); });
  await owner.set("jobs:t1", "stop");
  expect(stopped).toEqual(["t1"]);
  owner.dispose();
});
