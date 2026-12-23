import { expect, test } from "bun:test";
import { createPresenter } from "../../src/ask/presenter";
import { registerAskTools } from "../../src/ask/tools";

const theme = { fg: (_c: string, text: string) => text, bold: (text: string) => text };

function fakeUi() {
  let placement: any;
  let blocked: any;
  const ui = {
    custom(factory: any, options?: any): Promise<any> {
      placement = options;
      blocked = options?.blocked;
      const tui = { terminal: { rows: 24, columns: 80 }, requestRender() {} };
      return new Promise((resolve) => {
        const component = factory(tui, theme, { matches: () => false }, resolve);
        component.handleInput("\r");
      });
    },
  } as any;
  return { ui, get placement() { return placement; }, get blocked() { return blocked; } };
}

test("the presenter uses the inline dialog host and blocked question status", async () => {
  const fake = fakeUi();
  const presenter = createPresenter(fake.ui);
  const result = await presenter(
    [{ id: "scope", prompt: "Scope?", type: "single", options: [{ label: "App" }, { label: "Core" }] }],
    { signal: new AbortController().signal },
  );
  expect(result.answers.scope?.values).toEqual(["App"]);
  expect(fake.placement?.overlay).toBeUndefined();
  expect(fake.blocked).toEqual({ kind: "question", message: "Waiting for your answer" });
});

test("registerAskTools registers ask_user, and ask_user_question only when asked to", () => {
  const register = (legacyTool?: boolean) => {
    const tools: { name: string; parameters: unknown }[] = [];
    registerAskTools({ registerTool: (tool: any) => tools.push(tool) } as any, legacyTool === undefined ? {} : { legacyTool });
    return tools;
  };
  expect(register().map((tool) => tool.name)).toEqual(["ask_user"]);
  expect(register(false).map((tool) => tool.name)).toEqual(["ask_user"]);
  const both = register(true);
  expect(both.map((tool) => tool.name)).toEqual(["ask_user_question", "ask_user"]);
  expect(both.every((tool) => tool.parameters !== undefined)).toBe(true);
});

test("aborting the presenter signal closes the form as cancelled and ignores a later answer", async () => {
  const controller = new AbortController();
  let component: any;
  const closes: unknown[] = [];
  const ui = {
    custom(factory: any): Promise<any> {
      const tui = { terminal: { rows: 24, columns: 80 }, requestRender() {} };
      return new Promise((resolve) => {
        component = factory(tui, theme, { matches: () => false }, (value: unknown) => {
          closes.push(value);
          resolve(value);
        });
      });
    },
  } as any;
  const pending = createPresenter(ui)(
    [{ id: "scope", prompt: "Scope?", type: "single", options: [{ label: "App" }] }],
    { signal: controller.signal },
  );
  controller.abort();
  const result = await pending;
  expect(result.status).toBe("cancelled");
  component.handleInput("\r");
  expect(closes).toEqual([undefined]);
});
