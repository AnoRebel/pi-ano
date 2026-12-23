import { expect, test } from "bun:test";
import { createModelsOwner } from "../../src/hub/owners/native";

const models = [{ provider: "acme", id: "big" }, { provider: "zeta", id: "z1" }];
function fakes(manager: Record<string, any>) {
  const calls: unknown[][] = [];
  const pi: any = {
    getThinkingLevel: () => "low",
    setThinkingLevel: (level: string) => calls.push(["thinking", level]),
    setModel: async (model: any) => (calls.push(["model", model.id]), model.provider !== "zeta"),
  };
  const ctx: any = {
    model: models[0],
    modelRegistry: { getAvailable: () => models, find: (p: string, id: string) => models.find((m) => m.provider === p && m.id === id) },
  };
  return { calls, owner: createModelsOwner(pi, ctx, () => manager as never) };
}

test("the Models tab edits the session model and thinking and saves defaults through Pi's settings", async () => {
  const saved: Record<string, unknown> = {};
  const manager = {
    getDefaultProvider: () => "acme", getDefaultModel: () => "big", getDefaultThinkingLevel: () => "high",
    getEnabledModels: () => ["zeta/z1"],
    setDefaultModelAndProvider: (provider: string, id: string) => (saved.default = `${provider}/${id}`),
    setDefaultThinkingLevel: (level: string) => (saved.thinking = level),
    setEnabledModels: (list: string[] | undefined) => (saved.scoped = list),
    reload: async () => {}, flush: async () => (saved.flushed = true), drainErrors: () => [],
  };
  const { owner, calls } = fakes(manager);
  const rows = Object.fromEntries(owner.rows().map((row) => [row.id, row]));
  expect(rows["models:model"]).toMatchObject({ kind: "model", value: "acme/big" });
  expect(rows["models:default"]).toMatchObject({ kind: "model", value: "acme/big", scope: "User" });
  expect(rows["models:scoped"]).toMatchObject({ kind: "list", ordered: true, value: ["zeta/z1"] });
  expect(rows["models:model"]!.choices?.map((choice) => choice.group)).toEqual(["acme", "zeta"]);

  await owner.set!("models:model", "acme/big");
  await expect(owner.set!("models:model", "zeta/z1") as Promise<unknown>).rejects.toThrow(/login/);
  await owner.set!("models:thinking", "high");
  expect(calls).toEqual([["model", "big"], ["model", "z1"], ["thinking", "high"]]);

  expect(await owner.set!("models:default", "zeta/z1")).toContain("new sessions");
  await owner.set!("models:defaultThinking", "minimal");
  await owner.set!("models:scoped", ["acme/big", "zeta/z1"]);
  expect(saved).toMatchObject({ default: "zeta/z1", thinking: "minimal", scoped: ["acme/big", "zeta/z1"], flushed: true });
  await owner.set!("models:scoped", []);
  expect(saved.scoped).toBeUndefined();
});

test("a settings file that fails to save is reported, not claimed as saved", async () => {
  let errors: unknown[] = [];
  const manager = { setDefaultModelAndProvider() {}, reload: async () => {}, flush: async () => (errors = [new Error("EACCES")]), drainErrors: () => errors.splice(0) };
  const { owner } = fakes(manager);
  await expect(owner.set!("models:default", "acme/big") as Promise<unknown>).rejects.toThrow(/could not be saved/);
});

test("an older host without a settings method gets a read-only row that says where to change it", () => {
  const { owner } = fakes({ getDefaultModel: () => "big" });
  const rows = Object.fromEntries(owner.rows().map((row) => [row.id, row]));
  for (const id of ["models:default", "models:defaultThinking", "models:scoped"]) {
    expect(rows[id]!.kind).toBe("readonly");
    expect(rows[id]!.changeHint).toBeTruthy();
  }
  expect(rows["models:model"]!.kind).toBe("model");
});
