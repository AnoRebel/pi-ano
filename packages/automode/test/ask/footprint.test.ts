// Adapted from pi-ask (MIT, Gagan Devagiri)
import { expect, test } from "bun:test";
import { registerAskTools } from "../../src/ask/tools";

/**
 * Est. tokens each registered tool adds to every request: name, description, prompt snippet and
 * guidelines, and the JSON input schema, at about 3.5 characters per token (docs/performance.md).
 * Raise a ceiling only on purpose, and update the numbers in the README and docs/ask.md.
 */
const CEILINGS: Record<string, number> = { ask_user: 260, ask_user_question: 200 };

function registered() {
  const tools: any[] = [];
  registerAskTools({ registerTool: (tool: any) => tools.push(tool) } as any, { legacyTool: true });
  return tools;
}

const footprint = (tool: any): number =>
  Math.round(
    [tool.name, tool.description, tool.promptSnippet ?? "", (tool.promptGuidelines ?? []).join("\n"), JSON.stringify(tool.parameters)].join("")
      .length / 3.5,
  );

for (const name of Object.keys(CEILINGS)) {
  test(`${name} stays under its token ceiling`, () => {
    const tool = registered().find((entry) => entry.name === name);
    const tokens = footprint(tool);
    expect(tokens, `${name}: ${tokens} est. tokens exceeds the ${CEILINGS[name]} ceiling`).toBeLessThanOrEqual(CEILINGS[name] as number);
  });
}

test("schemas carry no per-field description prose", () => {
  for (const tool of registered()) {
    // A property *named* description holds an object schema and survives this check.
    const prose: string[] = [];
    JSON.stringify(tool.parameters, (key, value) => {
      if (key === "description" && typeof value === "string") prose.push(value);
      return value;
    });
    expect(prose, tool.name).toEqual([]);
  }
});

test("by default only ask_user costs context", () => {
  const tools: any[] = [];
  registerAskTools({ registerTool: (tool: any) => tools.push(tool) } as any);
  expect(tools.map((tool) => tool.name)).toEqual(["ask_user"]);
});
