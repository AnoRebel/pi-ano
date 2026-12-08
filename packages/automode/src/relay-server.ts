import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { realpathSync, statSync } from "node:fs";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { executeLegacy, legacySchema, errorResult } from "@anorebel/pi-ano-ask";
import { forwardDecision, forwardQuestion, serve, type PermissionDecision, type QuestionReply, type Route } from "./bridge.js";
import type { Request } from "./types.js";

const INSTANCE_EVENT = "pi-ano:automode:relay-instance:v1";

export interface RelayHandlers {
  agentDir: string;
  decide?(request: Request, signal: AbortSignal): Promise<PermissionDecision>;
  ask?(request: Request, signal: AbortSignal): Promise<QuestionReply>;
  /** Read at each start; a root relay opens its socket only while this is true (default true). */
  enabled?(): boolean;
}

export interface Relay {
  route(): Route | undefined;
  /** True in a child session whose carrier supplied the owning session's route. */
  child(): boolean;
  active(): boolean;
  /** Opens the root socket (or re-registers a nested carrier) for this session, if not already active. */
  start(ctx: ExtensionContext): Promise<void>;
  /** Closes the socket and unregisters the carrier; the next start opens a new one. */
  stop(): Promise<void>;
  dispose(): Promise<void>;
}

interface InstanceApi {
  route: (value?: Route, carrier?: string) => void;
  get: () => { route?: Route; carrier?: string };
}

/**
 * One authenticated socket per interactive root. Child carriers forward their
 * decisions and questions here; nested children register the carrier again.
 * Call it from the extension factory: its session handlers are registered here.
 */
export function attachRelay(pi: ExtensionAPI, handlers: RelayHandlers | undefined, suppliedRoute?: Route, carrier?: string): Relay {
  let route = suppliedRoute;
  let childCarrier = carrier;
  let isChild = Boolean(suppliedRoute);
  let active = false;
  let cleanup: (() => Promise<void>) | undefined;
  let registration: { dispose(): void } | undefined;
  const self = fileURLToPath(import.meta.url);

  // Per-runner rendezvous on the event bus: the carrier and this runner's gate
  // find each other whichever extension loads first. Only a carrier hands out a route.
  const api: InstanceApi = {
    route: (value, nextCarrier) => {
      if (!value || suppliedRoute) return;
      route = value;
      isChild = true;
      if (nextCarrier) childCarrier = nextCarrier;
    },
    get: () => ({ ...(suppliedRoute ? { route: suppliedRoute } : {}), ...(childCarrier ? { carrier: childCarrier } : {}) }),
  };
  const meet = (other: InstanceApi) => {
    if (suppliedRoute) other.route(suppliedRoute, childCarrier);
    else {
      const found = other.get();
      api.route(found.route, found.carrier);
    }
  };
  pi.events.on(INSTANCE_EVENT, (data: unknown) => {
    const query = data as { api?: InstanceApi } | undefined;
    if (query?.api && query.api !== api) meet(query.api);
  });
  pi.events.emit(INSTANCE_EVENT, { api });

  function required(sessionId: string, extension: string): void {
    registration?.dispose();
    registration = registerChildCarrier({ sessionId, extensions: [{ id: "automode-relay", path: extension }], requireForAllRunners: true });
  }

  // A child carrier registers the forwarding question tool once.
  if (suppliedRoute) {
    pi.registerTool({
      name: "ask_user_question",
      description: "Ask the human through the owning session's relay.",
      parameters: legacySchema,
      execute: async (_id: string, params: unknown, signal: AbortSignal, _update: unknown, next: ExtensionContext) => {
        if (!route) return errorResult("no_ui");
        const request: Request = { tool: "ask_user_question", input: params as Record<string, unknown>, cwd: next.cwd };
        const reply = await forwardQuestion(route, request, signal);
        return reply ?? errorResult("no_ui");
      },
    } as never);
  }

  // a stop (or a newer start) bumps the generation: a start still awaiting its socket then cleans up
  let generation = 0;
  let starting: Promise<void> | undefined;

  async function stop(): Promise<void> {
    generation += 1;
    active = false;
    registration?.dispose();
    registration = undefined;
    const done = cleanup;
    cleanup = undefined;
    if (!suppliedRoute && !isChild) route = undefined;
    await done?.().catch(() => undefined);
  }

  function start(next: ExtensionContext): Promise<void> {
    if (active) return Promise.resolve();
    starting ??= begin(next).finally(() => {
      starting = undefined;
    });
    return starting;
  }

  async function begin(next: ExtensionContext): Promise<void> {
    const gen = generation;
    const sessionId = next.sessionManager.getSessionId();

    // carrier: keep the owning route and pass the carrier on to nested children
    if (suppliedRoute) {
      active = true;
      try {
        required(sessionId, childCarrier ?? self);
      } catch {
        next.ui.notify?.("Automode relay: nested child carrier registration failed.", "error");
      }
      return;
    }
    // a child's own gate forwards through the carrier; a headless root has no human to relay to
    if (isChild || !handlers?.decide || !handlers.ask || !next.hasUI) return;
    if (handlers.enabled && !handlers.enabled()) return;

    const storage = path.join(handlers.agentDir, "pi-ano", "relay");
    fs.mkdirSync(storage, { recursive: true, mode: 0o700 });
    const runtime = fs.mkdtempSync(path.join(storage, "run-"));
    fs.chmodSync(runtime, 0o700);
    const own = { socket: path.join(runtime, "p.sock"), token: randomUUID().replaceAll("-", "") + randomUUID().replaceAll("-", "") };
    const child = path.join(runtime, "child.ts");
    fs.writeFileSync(
      child,
      `import { attachRelay } from ${JSON.stringify(self)};\nexport default function (pi) { attachRelay(pi, { agentDir: ${JSON.stringify(handlers.agentDir)} }, ${JSON.stringify(own)}, ${JSON.stringify(child)}); }\n`,
      { mode: 0o600 },
    );
    const remove = () => fs.rmSync(runtime, { recursive: true, force: true });
    let server: Awaited<ReturnType<typeof serve>>;
    try {
      server = await serve(
        own,
        (request, signal) => handlers.decide!(request, signal),
        (request, signal) => handlers.ask!(request, signal),
      );
    } catch (error) {
      remove();
      throw error;
    }
    if (gen !== generation) {
      await server.close();
      remove();
      return;
    }
    try {
      required(sessionId, child);
    } catch (error) {
      await server.close();
      remove();
      throw error;
    }
    route = own;
    cleanup = async () => {
      await server.close();
      remove();
    };
    active = true;
  }

  pi.on("session_start", async (_event, next) => {
    try {
      await start(next);
    } catch {
      next.ui.notify?.("Automode relay could not start: subagents will decide without you.", "warning");
    }
  });
  pi.on("session_shutdown", async () => {
    await stop();
  });

  return {
    route: () => route,
    child: () => isChild,
    active: () => active,
    start,
    stop,
    dispose: stop,
  };
}

export type { PermissionDecision, QuestionReply } from "./bridge.js";


interface ChildExtension { id: string; path: string; requireForAllRunners?: true }
interface ChildRegistry { version: 1; bySession: Map<string, readonly ChildExtension[]> }

const CHILD_REGISTRY_KEY = Symbol.for("pi-subagents.required-child-extensions.v1");

/**
 * pi-subagents keeps this registry on globalThis (versioned symbol v1), so an
 * extension can require carrier extensions without importing the package and
 * without creating a second package instance. It works identically under Pi
 * and Pi-Bolt (no runtime module resolution, nothing to pre-bundle).
 */
export function registerChildCarrier(input: {
  sessionId: string;
  extensions: { id: string; path: string }[];
  requireForAllRunners?: boolean;
}): { dispose(): void } {
  const root = globalThis as unknown as Record<symbol, unknown>;
  let store = root[CHILD_REGISTRY_KEY] as ChildRegistry | undefined;
  if (store === undefined) {
    store = { version: 1, bySession: new Map() };
    root[CHILD_REGISTRY_KEY] = store;
  }
  if (!store || store.version !== 1 || !(store.bySession instanceof Map)) {
    throw new Error("unsupported pi-subagents required-child-extension registry");
  }
  if (store.bySession.has(input.sessionId)) {
    throw new Error(`required child extensions already registered for session ${input.sessionId}`);
  }

  const ids = new Set<string>();
  const paths = new Set<string>();
  const canonical = input.extensions.map((entry, index) => {
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(entry.id)) throw new Error(`invalid required extension id at ${index}`);
    if (!entry.path.trim() || entry.path.includes("\0") || Buffer.byteLength(entry.path) > 4096) throw new Error(`invalid required extension path at ${index}`);
    const resolved = realpathSync(entry.path);
    if (!statSync(resolved).isFile()) throw new Error(`required extension ${entry.id} is not a file`);
    if (ids.has(entry.id) || paths.has(resolved)) throw new Error(`duplicate required extension ${entry.id}`);
    ids.add(entry.id);
    paths.add(resolved);
    return { id: entry.id, path: resolved, ...(input.requireForAllRunners ? { requireForAllRunners: true as const } : {}) };
  });
  const frozen = Object.freeze(canonical.map((entry) => Object.freeze(entry)));
  store.bySession.set(input.sessionId, frozen);
  return {
    dispose() {
      if (store?.bySession.get(input.sessionId) === frozen) store.bySession.delete(input.sessionId);
    },
  };
}
