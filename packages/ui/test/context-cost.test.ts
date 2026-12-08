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
async function modelView(cwd: string, withUi: boolean): Promise<{ prompt: string; tools: string; overridden: string[] }> {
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
  return { prompt: session.systemPrompt, tools: JSON.stringify(tools), overridden };
}

test("the UI's tool cards add nothing to the model context", async () => {
  const cwd = temp("pi-ano-ui-cwd-");
  const native = await modelView(cwd, false);
  const withUi = await modelView(cwd, true);
  // the UI really did re-register Pi's tools (with its own renderers)...
  expect(withUi.overridden).toEqual(["read", "edit", "write"]);
  // ...and the model sees byte-for-byte the same tools and prompt as without it
  expect(JSON.parse(withUi.tools).map((tool: { name: string }) => tool.name)).toContain("edit");
  expect(withUi.tools).toBe(native.tools);
  expect(withUi.prompt).toBe(native.prompt);
});
