// Adapted from pi-automode (MIT, Gagan Devagiri): src/launcher.ts

/**
 * Verified launcher. Pi skips an extension that fails to load and carries on, so with automode
 * installed as an ordinary extension a broken gate means an unguarded session that looks the same.
 * This starts Pi through its SDK with automode as the only executable extension and the built-in
 * file and shell tools it reads, and checks the gate loaded and registered its hook before the TUI
 * starts, at session start, and after every session replacement (/new, /resume, /fork, /reload).
 * Anything wrong exits instead of running unguarded. Not a sandbox.
 */

import {
  createAgentSessionFromServices,
  createAgentSessionRuntime,
  createAgentSessionServices,
  getAgentDir,
  InteractiveMode,
  SessionManager,
  SettingsManager,
  type AgentSessionRuntime,
  type CreateAgentSessionRuntimeFactory,
  type ExtensionFactory,
  type InlineExtension,
} from "@earendil-works/pi-coding-agent";

/** Tools the gate reads the target of; the launcher activates exactly these. */
export const GUARDED_TOOLS = ["read", "bash", "edit", "write", "grep", "find", "ls"] as const;
/** Built-in extensions that run tools or other code the gate can't read: never loaded here. */
export const DISABLED_BUILTIN_EXTENSIONS = ["mcp", "codemode", "tool-search", "llama.cpp"] as const;
export const GATE_EXTENSION_NAME = "automode";

/** Reported by the gate at session start. A disabled gate is healthy; a failed one is not. */
export interface AutomodeHealth {
  initialized: boolean;
  enabled: boolean;
  guardedTools: string[];
  error?: string;
}

export interface LauncherDeps {
  /** The gate, given a health callback: `createAutomode` from `./index.js`. */
  createGate: (onHealth: (health: AutomodeHealth) => void) => ExtensionFactory;
  cwd?: string;
  agentDir?: string;
  /** Test seam: extra inline extensions. The bin passes none. */
  extraInlineExtensions?: InlineExtension[];
  /** Called when the gate is lost after startup (default: stop, dispose, exit 1). */
  onFatal?: (message: string) => void;
  out?: (line: string) => void;
  err?: (line: string) => void;
}

export function evaluateHealth(health: AutomodeHealth | undefined): string[] {
  if (!health) return ["gate did not report its health"];
  if (typeof health.initialized !== "boolean" || typeof health.enabled !== "boolean" || !Array.isArray(health.guardedTools)) {
    return ["gate health report is malformed"];
  }
  const problems: string[] = [];
  if (!health.initialized) problems.push("gate is not initialized");
  if (health.error) problems.push(`gate reported: ${health.error}`);
  for (const tool of GUARDED_TOOLS) if (!health.guardedTools.includes(tool)) problems.push(`gate does not guard ${tool}`);
  return problems;
}

export class GateVerificationError extends Error {
  constructor(readonly problems: string[]) {
    super(`automode gate verification failed:\n${problems.map((problem) => `  - ${problem}`).join("\n")}`);
    this.name = "GateVerificationError";
  }
}

interface Extensions {
  extensions: { path: string; handlers: Map<string, unknown[]> }[];
  errors: { path: string; error: string }[];
}

/** Loads the gate per runtime generation and checks it at each checkpoint. */
export class GateSupervisor {
  private health: AutomodeHealth | undefined;
  private factoryError: string | undefined;
  private fatalSent = false;

  constructor(
    private readonly deps: LauncherDeps,
    private readonly fatal: (message: string) => void,
  ) {}

  inlineExtension(): InlineExtension {
    return {
      name: GATE_EXTENSION_NAME,
      factory: async (pi) => {
        this.health = undefined;
        this.factoryError = undefined;
        try {
          await this.deps.createGate((health) => {
            this.health = health;
          })(pi);
        } catch (error) {
          this.factoryError = error instanceof Error ? error.message : String(error);
          // /reload swallows factory errors: escalate rather than continue unguarded
          this.fail(`gate failed to load: ${this.factoryError}`);
          throw error;
        }
        // registered after the gate's own handler, so its report is in by now
        pi.on("session_start", () => {
          const problems = this.verifySessionStart();
          if (problems.length) this.fail(`gate check at session start failed: ${problems.join("; ")}`);
        });
      },
    };
  }

  private fail(message: string): void {
    queueMicrotask(() => {
      if (this.fatalSent) return;
      this.fatalSent = true;
      this.fatal(message);
    });
  }

  /** Before any TUI or prompt: no load errors, the gate is present and hooks tool calls. */
  verifyLoad(result: Extensions): string[] {
    const problems: string[] = [];
    if (this.factoryError) problems.push(`gate failed to load: ${this.factoryError}`);
    for (const { path, error } of result.errors) problems.push(`extension load error at ${path}: ${error}`);
    const gate = result.extensions.find((extension) => extension.path === `<inline:${GATE_EXTENSION_NAME}>`);
    if (!gate) problems.push("the automode gate is not loaded");
    else if (!(gate.handlers.get("tool_call") ?? []).length) problems.push("the gate did not register its tool_call hook");
    if (this.health) problems.push(...evaluateHealth(this.health));
    return problems;
  }

  verifySessionStart(): string[] {
    return [...(this.factoryError ? [`gate failed to load: ${this.factoryError}`] : []), ...evaluateHealth(this.health)];
  }

  currentHealth(): AutomodeHealth | undefined {
    return this.health;
  }
}

/** The runtime factory: project settings untrusted, no discovered extensions, only the guarded tools. */
export function verifiedRuntimeFactory(deps: LauncherDeps, supervisor: GateSupervisor): CreateAgentSessionRuntimeFactory {
  return async ({ cwd, agentDir, sessionManager, sessionStartEvent }) => {
    // project settings can widen tools, add packages or run credential commands: not merged here
    const settingsManager = SettingsManager.create(cwd, agentDir, { projectTrusted: false });
    const services = await createAgentSessionServices({
      cwd,
      agentDir,
      settingsManager,
      modelRuntimeSignal: AbortSignal.timeout(15_000),
      resourceLoaderOptions: {
        noExtensions: true,
        disabledBuiltinExtensions: [...DISABLED_BUILTIN_EXTENSIONS],
        extensionFactories: [supervisor.inlineExtension(), ...(deps.extraInlineExtensions ?? [])],
      },
    });
    const created = await createAgentSessionFromServices({
      services,
      sessionManager,
      ...(sessionStartEvent !== undefined ? { sessionStartEvent } : {}),
      tools: [...GUARDED_TOOLS],
    });
    const problems = supervisor.verifyLoad(services.resourceLoader.getExtensions());
    if (problems.length) throw new GateVerificationError(problems);
    return { ...created, services, diagnostics: services.diagnostics };
  };
}

export async function createVerifiedRuntime(deps: LauncherDeps, sessionManager?: SessionManager) {
  const cwd = deps.cwd ?? process.cwd();
  const supervisor = new GateSupervisor(deps, deps.onFatal ?? ((message) => deps.err?.(message)));
  const runtime = await createAgentSessionRuntime(verifiedRuntimeFactory(deps, supervisor), {
    cwd,
    agentDir: deps.agentDir ?? getAgentDir(),
    sessionManager: sessionManager ?? SessionManager.create(cwd),
  });
  return { runtime, supervisor };
}

/** `--check`: verified start without TUI, session file or model call. */
export async function runCheck(deps: LauncherDeps): Promise<{ code: number; lines: string[] }> {
  const cwd = deps.cwd ?? process.cwd();
  let runtime: AgentSessionRuntime | undefined;
  try {
    const verified = await createVerifiedRuntime(deps, SessionManager.inMemory(cwd));
    runtime = verified.runtime;
    await runtime.session.bindExtensions({ onError: () => {} });
    const problems = verified.supervisor.verifySessionStart();
    const active = runtime.session.getActiveToolNames().slice().sort();
    const expected = [...GUARDED_TOOLS].sort();
    if (active.join() !== expected.join()) problems.push(`active tools are [${active.join(", ")}], expected [${expected.join(", ")}]`);
    if (problems.length) return { code: 1, lines: problems.map((problem) => `automode: ${problem}`) };
    const health = verified.supervisor.currentHealth();
    return {
      code: 0,
      lines: ["automode gate verified", `state: ${health?.enabled ? "on" : "off (run /automode on)"}`, `tools: ${expected.join(", ")}`, `workspace: ${cwd}`],
    };
  } catch (error) {
    return { code: 1, lines: [error instanceof GateVerificationError ? error.message : `automode launcher failed: ${error instanceof Error ? error.message : String(error)}`] };
  } finally {
    await runtime?.dispose().catch(() => undefined);
  }
}

export const USAGE = `pi-ano-automode: start Pi with a verified automode gate

  pi-ano-automode           verify the gate, then start the Pi TUI
  pi-ano-automode --check   verify the gate and exit (no TUI, no model call)
  pi-ano-automode --help    this help

Loads only the automode gate and the tools it checks (${GUARDED_TOOLS.join(", ")}).
Other extensions, MCP, codemode and project settings are not loaded. Not a sandbox.`;

export async function runLauncher(argv: string[], deps: LauncherDeps): Promise<number> {
  const out = deps.out ?? ((line: string) => process.stdout.write(`${line}\n`));
  const err = deps.err ?? ((line: string) => process.stderr.write(`${line}\n`));
  if (argv.some((arg) => arg === "--help" || arg === "-h")) {
    out(USAGE);
    return 0;
  }
  const unknown = argv.find((arg) => arg !== "--check");
  if (unknown) {
    err(`pi-ano-automode: unknown argument ${unknown}\n${USAGE}`);
    return 2;
  }
  if (argv.includes("--check")) {
    const result = await runCheck({ ...deps, err });
    for (const line of result.lines) (result.code === 0 ? out : err)(line);
    return result.code;
  }

  let runtime: AgentSessionRuntime | undefined;
  let tui: InteractiveMode | undefined;
  const fatal =
    deps.onFatal ??
    ((message: string) => {
      err(`\npi-ano-automode: the gate was lost; stopping instead of running unguarded.\n  ${message}`);
      try {
        tui?.stop();
      } catch {
        // best effort
      }
      void (runtime?.dispose() ?? Promise.resolve()).finally(() => process.exit(1));
    });
  try {
    const verified = await createVerifiedRuntime({ ...deps, onFatal: fatal, err });
    runtime = verified.runtime;
    const errors = runtime.diagnostics.filter((diagnostic) => diagnostic.type === "error");
    if (errors.length) {
      for (const diagnostic of errors) err(`pi-ano-automode: ${diagnostic.message}`);
      await runtime.dispose().catch(() => undefined);
      return 1;
    }
    runtime.setRebindSession(async () => {
      if (!runtime) return;
      const problems = verified.supervisor.verifyLoad(runtime.services.resourceLoader.getExtensions());
      if (problems.length) fatal(`gate check after session replacement failed: ${problems.join("; ")}`);
    });
    tui = new InteractiveMode(runtime, {
      startupDiagnostics: [...runtime.diagnostics],
      ...(runtime.modelFallbackMessage !== undefined ? { modelFallbackMessage: runtime.modelFallbackMessage } : {}),
    });
    await tui.run();
    await runtime.dispose();
    return 0;
  } catch (error) {
    err(error instanceof GateVerificationError ? error.message : `pi-ano-automode failed to start: ${error instanceof Error ? error.message : String(error)}`);
    await runtime?.dispose().catch(() => undefined);
    return 1;
  }
}
