export const SETTINGS_TABS = ["general", "appearance", "ui", "ask", "search", "automode", "subagents", "mcp", "jobs", "models", "tools", "helpers"] as const;
export type SettingsTab = (typeof SETTINGS_TABS)[number];

export type SettingsRowValue = string | boolean;

/** Row contract shared by the settings hub and every package that owns rows. */
export interface SettingsRow {
  id: string;
  label: string;
  group: string;
  scope: "User" | "Session" | "Owner" | "Private";
  kind: "toggle" | "choice" | "handoff" | "readonly";
  value: SettingsRowValue;
  help: string;
  choices?: readonly { label: string; value: SettingsRowValue }[];
  command?: string;
  unavailable?: string;
  source?: string;
  reorder?: "segment" | "panel";
}

export interface SettingsOwner {
  id: string;
  title: string;
  tabs: readonly SettingsTab[];
  rows(): SettingsRow[];
  /** Applies a changed row immediately; the package owns persistence. */
  set?(id: string, value: SettingsRowValue): void | Promise<void>;
  save?(): Promise<void>;
  apply?(): void;
  isCurrent?(): boolean;
}

export const SETTINGS_OWNER_VERSION = 1;
export const OWNER_REGISTER_EVENT = "pi-ano:settings-owner:register:v1";

export interface OwnerRegisterRequest {
  version: number;
  sessionId: string;
  owner: SettingsOwner;
  result?: OwnerRegistration | { ok: false; error: Error };
}

export type OwnerRegistration = { ok: true; dispose(): void } | { ok: false; error: Error };

export interface RegisteredOwner {
  dispose(): void;
}

export interface SettingsOwnerRegistry {
  register(request: OwnerRegisterRequest): OwnerRegistration;
  list(sessionId: string): SettingsOwner[];
  rows(sessionId: string, tab: SettingsTab): SettingsRow[];
  clear(sessionId?: string): void;
}

/** Session-scoped registry; owners register over the event bus so packages share nothing else. */
export function createOwnerRegistry(): SettingsOwnerRegistry {
  const sessions = new Map<string, Map<string, SettingsOwner>>();

  const session = (sessionId: string): Map<string, SettingsOwner> => {
    const existing = sessions.get(sessionId);
    if (existing) return existing;
    const created = new Map<string, SettingsOwner>();
    sessions.set(sessionId, created);
    return created;
  };

  return {
    register(request) {
      if (request.version !== SETTINGS_OWNER_VERSION) {
        return { ok: false, error: new Error(`unsupported settings owner contract version ${request.version}`) };
      }
      const owners = session(request.sessionId);
      if (owners.has(request.owner.id)) {
        return { ok: false, error: new Error(`settings owner ${request.owner.id} is already registered for this session`) };
      }
      owners.set(request.owner.id, request.owner);
      return {
        ok: true,
        dispose() {
          if (owners.get(request.owner.id) === request.owner) owners.delete(request.owner.id);
        },
      };
    },
    list: (sessionId) => [...(sessions.get(sessionId)?.values() ?? [])],
    rows(sessionId, tab) {
      const rows: SettingsRow[] = [];
      for (const owner of sessions.get(sessionId)?.values() ?? []) {
        if (!owner.tabs.includes(tab)) continue;
        rows.push(...owner.rows());
      }
      return rows;
    },
    clear(sessionId) {
      if (sessionId === undefined) sessions.clear();
      else sessions.delete(sessionId);
    },
  };
}

/** Registers through the event bus; throws when no hub listens or the id is taken. */
export function registerOwner(
  pi: { events: { emit(event: string, payload: unknown): void } },
  sessionId: string,
  owner: SettingsOwner,
): RegisteredOwner {
  const request: OwnerRegisterRequest = { version: SETTINGS_OWNER_VERSION, sessionId, owner };
  pi.events.emit(OWNER_REGISTER_EVENT, request);
  if (!request.result) throw new Error("the pi-ano settings hub is not loaded; no settings owner registry answered");
  if (!request.result.ok) throw request.result.error;
  return { dispose: request.result.dispose };
}
