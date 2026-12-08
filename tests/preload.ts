import { homedir } from "node:os";
import { join, resolve } from "node:path";

export const repoRoot = resolve(import.meta.dir, "..");
export const runtimeNodeModules = join(repoRoot, "node_modules");
export const agentDir = process.env.PI_CODING_AGENT_DIR ?? join(homedir(), ".pi", "agent");

export const sdk = await import("@earendil-works/pi-coding-agent");
export const tui = await import("@earendil-works/pi-tui");

/** Bun resolves these TS paths directly; loadLocal keeps ported tests' call shape. */
export const loadLocal = {
  import: (path: string) => import(path),
};
