import { expect, test } from "bun:test";
import { createSubagentClient, createSubagentView, parseFleet } from "../src/subagents";

type Call = { method: string; params: Record<string, unknown> };

function fakeRpc(replies: Record<string, unknown> = {}) {
  const calls: Call[] = [];
  const rpc = {
    async call(method: string, params: Record<string, unknown> = {}) {
      calls.push({ method, params });
      return replies[method] ?? {};
    },
  };
  return { rpc, calls };
}

const fleetReply = {
  data: {
    asyncSnapshot: {
      runs: [
        { id: "run-1", agent: "reviewer", state: "running", startedAt: Date.now() - 72_000, usage: { cost: 0.04 } },
        { id: "run-2", agent: "port-check", state: "queued" },
        { id: "run-3", agent: "audit", state: "completed", findings: 2 },
        { id: "run-4", agent: "ui", state: "failed" },
      ],
    },
  },
};

test("fleet maps every documented state and keeps elapsed/cost/findings", () => {
  const runs = parseFleet(fleetReply);
  expect(runs.map((run) => run.state)).toEqual(["running", "queued", "done", "failed"]);
  expect(runs[0]).toMatchObject({ id: "run-1", name: "reviewer", cost: "$0.04" });
  expect(runs[0]?.elapsed).toMatch(/\d+m/);
  expect(runs[2]?.findings).toBe(2);
});

test("the client calls the documented RPC methods and params", async () => {
  const { rpc, calls } = fakeRpc({ ping: { ok: true }, status: fleetReply, steer: { ok: true }, resume: { ok: true }, interrupt: { ok: true }, stop: { ok: true } });
  const client = createSubagentClient(rpc);

  expect(await client.ping()).toBe(true);
  expect((await client.fleet())[0]?.id).toBe("run-1");
  await client.steer("run-1", "keep going", "follow_up");
  await client.resume("run-3", "check again");
  await client.interrupt("run-1");
  await client.stop("run-1");

  expect(calls.map((call) => call.method)).toEqual(["ping", "status", "steer", "resume", "interrupt", "stop"]);
  expect(calls[2]?.params).toMatchObject({ id: "run-1", message: "keep going", mode: "follow_up" });
  expect(calls[3]?.params).toMatchObject({ id: "run-3", message: "check again" });
});

test("without a live RPC the view is read-only and lists no invented runs", async () => {
  const { rpc } = fakeRpc({ ping: { ok: false } });
  const view = createSubagentView(createSubagentClient(rpc));
  expect(await view.fleet()).toEqual([]);
  expect(view.readOnly()).toBe(true);
  expect(view.steerBox()).toBe(false);
});

test("opening a run reads its transcript and closes without stopping it", async () => {
  const { rpc, calls } = fakeRpc({
    ping: { ok: true },
    status: { data: { transcript: { lines: ["read legacy.ts", "2 files changed"] } } },
  });
  const view = createSubagentView(createSubagentClient(rpc));
  expect(await view.open("run-1")).toBe(true);
  expect(view.transcript()).toEqual(["read legacy.ts", "2 files changed"]);
  expect(view.selected()).toBe("run-1");
  expect(calls.some((call) => call.method === "stop")).toBe(false);

  view.back();
  expect(view.selected()).toBeUndefined();
  expect(view.transcript()).toEqual([]);
});

test("steer, resume and stop are refused when the RPC is absent", async () => {
  const view = createSubagentView(createSubagentClient(undefined));
  expect(await view.open("run-1")).toBe(false);
  expect(view.readOnly()).toBe(true);
  expect(view.steerBox()).toBe(false);
});
