export interface Action {
  id: string;
  defaultKey?: string;
  command?: string;
  description?: string;
  mouse?: unknown;
  run?: (context?: unknown) => void;
}

export interface Conflict {
  key: string;
  owners: string[];
}

export interface BindResult {
  ok: boolean;
  conflict?: string;
}

export interface ActionRegistry {
  register(action: Action): void;
  unregister(id: string): void;
  bind(id: string, key: string): BindResult;
  keys(): Record<string, string>;
  resolve(key: string): Action | undefined;
  byId(id: string): Action | undefined;
  actions(): Action[];
  conflicts(): Conflict[];
}

/** One key per action; a refused binding is reported, never silently stolen. */
export function createActionRegistry(): ActionRegistry {
  const actions = new Map<string, Action>();
  const bindings = new Map<string, string>();
  const refused: Conflict[] = [];

  const bind = (id: string, key: string, report: boolean): BindResult => {
    if (!actions.has(id)) return { ok: false, conflict: undefined };
    const existing = bindings.get(key);
    if (existing && existing !== id) {
      if (report) {
        const found = refused.find((entry) => entry.key === key);
        if (found) {
          if (!found.owners.includes(id)) found.owners.push(id);
        } else {
          refused.push({ key, owners: [existing, id] });
        }
      }
      return { ok: false, conflict: existing };
    }

    const previous = actions.get(id)?.defaultKey;
    const currentKey = [...bindings.entries()].find(([, owner]) => owner === id)?.[0] ?? previous;
    if (currentKey && currentKey !== key) bindings.delete(currentKey);
    bindings.set(key, id);
    const action = actions.get(id);
    if (action) action.defaultKey = key;
    return { ok: true };
  };

  return {
    register(action) {
      actions.set(action.id, { ...action });
      if (action.defaultKey) {
        const result = bind(action.id, action.defaultKey, true);
        if (!result.ok && result.conflict !== undefined) {
          const entry = actions.get(action.id);
          if (entry) delete entry.defaultKey;
        }
      }
    },
    unregister(id) {
      const action = actions.get(id);
      if (!action) return;
      if (action.defaultKey) bindings.delete(action.defaultKey);
      actions.delete(id);
    },
    bind: (id, key) => bind(id, key, true),
    keys: () => Object.fromEntries(bindings),
    resolve: (key) => {
      const id = bindings.get(key);
      return id ? actions.get(id) : undefined;
    },
    byId: (id) => actions.get(id),
    actions: () => [...actions.values()],
    conflicts: () => refused.map((entry) => ({ key: entry.key, owners: [...entry.owners] })),
  };
}

export interface FocusLease {
  acquire(owner: string, priority: number): boolean;
  release(owner: string): void;
  owner(): string | undefined;
  isActive(owner: string): boolean;
}

/** A single input owner; a higher-priority owner (a dialog) preempts the sidebar. */
export function createFocusLease(): FocusLease {
  let current: { owner: string; priority: number } | undefined;

  return {
    acquire(owner, priority) {
      if (!current || current.owner === owner) {
        current = { owner, priority };
        return true;
      }
      if (priority > current.priority) {
        current = { owner, priority };
        return true;
      }
      return false;
    },
    release(owner) {
      if (current?.owner === owner) current = undefined;
    },
    owner: () => current?.owner,
    isActive: (owner) => current?.owner === owner,
  };
}
