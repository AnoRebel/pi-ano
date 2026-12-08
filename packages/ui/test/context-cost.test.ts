import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAgentSession, DefaultResourceLoader, SessionManager, SettingsManager } from "@earendil-works/pi-coding-agent";
import ui from "../src/extension";

const dirs: string[] = [];
const temp = (prefix: string) => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
};
afterAll(() => {
  delete process.env.PI_CODING_AGENT_DIR;
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

/** What a real Pi session sends the model: the system prompt and every tool's name, description and schema. */
async function modelView(cwd: string, withUi: boolean): Promise<{ prompt: string; tools: string; overridden: string[]; renderers: number; resolved: Record<string, unknown> }> {
  const agentDir = temp("pi-ano-ui-agent-");
  process.env.PI_CODING_AGENT_DIR = agentDir;
  const settingsManager = SettingsManager.inMemory();
  const resourceLoader = new DefaultResourceLoader({
    cwd, agentDir, settingsManager, noSkills: true, noPromptTemplates: true, noThemes: true, noContextFiles: true,
    extensionFactories: withUi ? [ui] : [],
  });
  await resourceLoader.reload();
  const { session, extensionsResult } = await createAgentSession({ cwd, agentDir, resourceLoader, settingsManager, sessionManager: SessionManager.inMemory(cwd) });
  const tools = session.agent.state.tools.map((tool) => ({ name: tool.name, description: tool.description, parameters: tool.parameters }));
  const overridden = extensionsResult.extensions.flatMap((extension) => [...extension.tools.keys()]);
  const renderers = extensionsResult.extensions.reduce((total, extension) => total + (extension.toolRenderers?.length ?? 0), 0);
  // what Pi's interactive mode asks for when it draws a tool row
  const runner = (session as unknown as { extensionRunner: { resolveToolRenderers(name: string, base: () => unknown): unknown } }).extensionRunner;
  const resolved = Object.fromEntries(["read", "edit", "write", "bash"].map((name) => [name, runner.resolveToolRenderers(name, () => "pi")]));
  return { prompt: session.systemPrompt, tools: JSON.stringify(tools), overridden, renderers, resolved };
}

test("the UI's tool cards add nothing to the model context", async () => {
  const cwd = temp("pi-ano-ui-cwd-");
  const native = await modelView(cwd, false);
  const withUi = await modelView(cwd, true);
  // the UI registers renderers and no tools: Pi's tool objects are left alone...
  expect(withUi.renderers).toBe(1);
  expect(withUi.overridden).toEqual([]);
  expect(native.resolved).toEqual({ read: "pi", edit: "pi", write: "pi", bash: "pi" });
  for (const name of ["read", "edit", "write"]) expect(typeof (withUi.resolved[name] as { renderResult?: unknown }).renderResult).toBe("function");
  expect(withUi.resolved.bash).toBe("pi");
  // ...and the model sees byte-for-byte the same tools and prompt as without it
  expect(JSON.parse(withUi.tools).map((tool: { name: string }) => tool.name)).toContain("edit");
  expect(withUi.tools).toBe(native.tools);
  expect(withUi.prompt).toBe(native.prompt);
});
