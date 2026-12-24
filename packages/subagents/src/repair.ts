/**
 * Repairs tool arguments that weak models get wrong in predictable ways, before schema validation:
 * the whole object sent as a JSON string (or stuffed into one string field), a lone string or object
 * where a list belongs, `null` for an optional field, booleans or numbers sent as strings, `model`
 * holding a mode (`model: "inspect"`), and the one-task shape other tools use (`{task, agent, async}`).
 * It never invents a value: a missing required field stays missing and fails validation as before.
 */
const LISTS = new Set(["tasks", "ids"]);
const BOOLEANS = new Set(["detach", "worktree"]);
const INTEGERS = new Set(["timeoutMs", "step"]);

export interface Repaired { value: unknown; notes: string[] }

const isObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
function parse(text: string): unknown {
  const trimmed = text.trim();
  if (!/^[[{]/.test(trimmed)) return undefined;
  try { return JSON.parse(trimmed); } catch { return undefined; }
}

function fields(input: Record<string, unknown>, notes: string[], where: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, raw] of Object.entries(input)) {
    let value = raw;
    if (value === null) { notes.push(`dropped null ${where}${key}`); continue; }
    if (LISTS.has(key)) {
      if (typeof value === "string") {
        const parsed = parse(value);
        if (parsed !== undefined) { value = parsed; notes.push(`parsed ${where}${key} from a JSON string`); }
      }
      if (isObject(value) && key === "tasks") { value = [value]; notes.push(`wrapped a single ${where}${key} entry in a list`); }
      else if (typeof value === "string" && key === "ids") { value = [value]; notes.push(`wrapped a single ${where}${key} entry in a list`); }
      if (key === "tasks" && Array.isArray(value)) value = value.map((task, index) => {
        const parsed = typeof task === "string" ? parse(task) : undefined;
        if (isObject(parsed)) notes.push(`parsed tasks[${index}] from a JSON string`);
        const entry = isObject(parsed) ? parsed : task;
        return isObject(entry) ? fields(entry, notes, `tasks[${index}].`) : entry;
      });
    } else if (BOOLEANS.has(key) && (value === "true" || value === "false")) {
      value = value === "true"; notes.push(`read ${where}${key} "${String(raw)}" as a boolean`);
    } else if (INTEGERS.has(key) && typeof value === "string" && /^\s*\d+\s*$/.test(value)) {
      value = Number(value); notes.push(`read ${where}${key} "${String(raw)}" as a number`);
    }
    out[key] = value;
  }
  if (where.startsWith("tasks[")) {
    // `model: "inspect"` is a typo for mode; an empty model means none
    if ((out.model === "inspect" || out.model === "edit") && out.mode === undefined) { out.mode = out.model; delete out.model; notes.push(`read ${where}model "${String(out.mode)}" as mode`); }
    else if (typeof out.model === "string" && !out.model.trim()) { delete out.model; notes.push(`dropped empty ${where}model`); }
    if (typeof out.agent === "string" && out.template === undefined) { out.template = out.agent; delete out.agent; notes.push(`read ${where}agent as template`); }
  }
  return out;
}

const TASK_FIELDS = ["task", "mode", "role", "template", "agent", "name", "cwd", "model", "thinking", "worktree", "context", "attest", "acp"];

/** Returns the arguments unchanged (same reference) when nothing needed repair. */
export function repairArguments(input: unknown): Repaired {
  const notes: string[] = [];
  let value = input;
  if (typeof value === "string") {
    const parsed = parse(value);
    if (isObject(parsed)) { value = parsed; notes.push("parsed the arguments from a JSON string"); }
  }
  if (!isObject(value)) return { value: input, notes };
  // {"arguments": "{\"action\":...}"} or {"action": "{\"action\":...}"}: one string field holding the whole object.
  const entries = Object.entries(value);
  if (entries.length === 1 && typeof entries[0]![1] === "string") {
    const parsed = parse(entries[0]![1] as string);
    if (isObject(parsed) && typeof parsed.action === "string") { value = parsed; notes.push(`unpacked the arguments from the "${entries[0]![0]}" field`); }
  }
  // {task, agent, async}: one task with no action or tasks list, as other sub-agent tools take it.
  // Claude Code's Agent names: prompt, subagent_type, run_in_background.
  const flat = { ...(value as Record<string, unknown>) };
  if (flat.tasks === undefined && (flat.action === undefined || flat.action === "run")) {
    for (const [from, to] of [["prompt", "task"], ["subagent_type", "agent"], ["run_in_background", "async"]] as const) {
      if (flat[from] !== undefined && flat[to] === undefined) { flat[to] = flat[from]; delete flat[from]; }
    }
  }
  if (typeof flat.task === "string" && flat.tasks === undefined && (flat.action === undefined || flat.action === "run")) {
    const task: Record<string, unknown> = {};
    const rest: Record<string, unknown> = { action: "run" };
    for (const [key, entry] of Object.entries(flat)) {
      if (TASK_FIELDS.includes(key)) task[key] = entry;
      else if ((key === "async" || key === "background") && rest.detach === undefined) rest.detach = entry;
      else if (key !== "action") rest[key] = entry;
    }
    value = { ...rest, tasks: [task] };
    notes.push("read a single task given at the top level as run with one task");
  }
  const repaired = fields(value as Record<string, unknown>, notes, "");
  // status takes one id: ["x"] becomes "x" (several stay a list and fail, naming the field)
  if (repaired.action === "status" && repaired.id === undefined && Array.isArray(repaired.ids) && repaired.ids.length === 1) {
    repaired.id = repaired.ids[0]; delete repaired.ids; notes.push("read status ids as its one id");
  }
  // run/chain take cwd per task and no timeout: move a top-level cwd into the tasks, drop timeoutMs
  if ((repaired.action === "run" || repaired.action === "chain") && Array.isArray(repaired.tasks)) {
    if (typeof repaired.cwd === "string") {
      const cwd = repaired.cwd;
      repaired.tasks = repaired.tasks.map(task => isObject(task) && task.cwd === undefined ? { ...task, cwd } : task);
      delete repaired.cwd;
      notes.push("moved the top-level cwd into each task");
    }
    if (repaired.timeoutMs !== undefined) { delete repaired.timeoutMs; notes.push(`dropped timeoutMs: ${repaired.action} has none (wait takes one)`); }
  }
  return notes.length ? { value: repaired, notes } : { value: input, notes };
}

/**
 * Pi calls `prepareArguments` before validation and passes only the result to `execute`, so the
 * notes wait here, keyed by the repaired arguments, until `execute` takes them.
 */
const pending = new Map<string, string[]>();
export function prepare(input: unknown): unknown {
  const { value, notes } = repairArguments(input);
  if (notes.length) {
    pending.set(JSON.stringify(value), notes);
    while (pending.size > 32) pending.delete(pending.keys().next().value!);
  }
  return value;
}
/** Repairs again (for hosts without prepareArguments) and returns every note for this call. */
export function takeRepairs(input: unknown): Repaired {
  const { value, notes } = repairArguments(input);
  const key = JSON.stringify(value);
  const earlier = pending.get(key) ?? [];
  pending.delete(key);
  return { value, notes: [...earlier, ...notes] };
}
