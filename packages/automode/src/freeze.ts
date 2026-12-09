// Adapted from pi-automode (MIT, Gagan Devagiri): src/runtime/freeze.ts

/**
 * Pi passes one mutable `input` object to every `tool_call` handler and then to the tool, without
 * validating it again. The gate decides on a frozen private copy taken before its first await, and
 * on allow writes that copy back and freezes the host object, so neither an earlier handler still
 * holding a reference nor a later handler can change the call after the decision. A later handler
 * that tries throws, and Pi blocks the call.
 */

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null) return false;
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * Deep copy of a JSON-shaped value into frozen objects. Throws on functions, symbols, bigints,
 * class instances, accessors and cycles: the caller blocks rather than approve a value that could
 * change under it.
 */
export function freezeCopy(value: unknown, seen: Set<unknown> = new Set()): unknown {
  if (value === null || value === undefined || typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new TypeError("non-finite number in tool arguments");
    return value;
  }
  if (Array.isArray(value) || isPlainObject(value)) {
    if (seen.has(value)) throw new TypeError("circular structure in tool arguments");
    seen.add(value);
    let copy: unknown;
    if (Array.isArray(value)) copy = value.map((item) => freezeCopy(item, seen));
    else {
      const out: Record<string, unknown> = {};
      for (const key of Object.keys(value)) {
        // assigning "__proto__" sets the copy's prototype: hidden values the dialog never shows
        if (key === "__proto__") throw new TypeError("__proto__ key in tool arguments");
        const descriptor = Object.getOwnPropertyDescriptor(value, key)!;
        if (!("value" in descriptor)) throw new TypeError(`accessor property ${key} in tool arguments`);
        out[key] = freezeCopy(descriptor.value, seen);
      }
      copy = out;
    }
    seen.delete(value);
    return Object.freeze(copy);
  }
  throw new TypeError(`unsupported ${typeof value} in tool arguments`);
}

export type Frozen = { ok: true; args: Readonly<Record<string, unknown>> } | { ok: false; reason: string };

const STRING_FIELDS: Record<string, readonly string[]> = {
  bash: ["command"],
  powershell: ["command"],
  read: ["path"],
  write: ["path", "content"],
  edit: ["path"],
};

/** Freezes a copy of a call's arguments and checks the fields the gate reads have the type it reads them as. */
export function freezeArgs(tool: string, raw: unknown): Frozen {
  if (!isPlainObject(raw)) return { ok: false, reason: `${tool}: arguments must be an object` };
  let args: Record<string, unknown>;
  try {
    args = freezeCopy(raw) as Record<string, unknown>;
  } catch (error) {
    return { ok: false, reason: `${tool}: ${error instanceof Error ? error.message : String(error)}` };
  }
  for (const field of STRING_FIELDS[tool] ?? []) {
    if (typeof args[field] !== "string") return { ok: false, reason: `${tool}: "${field}" must be a string` };
  }
  for (const field of ["path", "file", "directory"]) {
    if (args[field] !== undefined && typeof args[field] !== "string") return { ok: false, reason: `${tool}: "${field}" must be a string` };
  }
  return { ok: true, args };
}

/** Makes the host's input exactly the approved arguments and freezes it, keeping the object Pi holds. */
export function applyFrozen(input: Record<string, unknown>, approved: Readonly<Record<string, unknown>>): boolean {
  // already frozen (by another gate): it can only stand if it is what was approved
  if (Object.isFrozen(input)) return JSON.stringify(input) === JSON.stringify(approved);
  try {
    for (const key of Object.keys(input)) if (!Object.hasOwn(approved, key)) delete input[key];
    for (const [key, value] of Object.entries(approved)) input[key] = value;
    Object.freeze(input);
    return true;
  } catch {
    // a non-configurable or read-only property someone defined: the approved call can't be pinned
    return false;
  }
}
