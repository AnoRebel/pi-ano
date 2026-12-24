// A tiny ACP agent over stdio for tests (newline-delimited JSON-RPC 2.0).
// FAKE_ACP: ok (default) streams a thought, text, a read tool call and usage, then reports;
//   permission asks to edit a file and reports what it was told; hang streams, then waits for
//   session/cancel (after session/load it reports at once); crash streams partial text, then exits mid-turn.
//   terminal, loop and bare make 12 calls the way claude-agent-acp does: announced as "Terminal" without
//   input, which then streams in pieces (12 different commands, one command 12 times, or never sent).
//   titles and titleloop do it the way pi-acp does: the command only as a title, output in _meta.
//   silentwrite edits a file without asking; refuse cancels every turn when a permission is refused,
//   refuseonce goes on when told to.
// FAKE_ACP_NOLOAD=1 leaves out loadSession. FAKE_ACP_LOG appends every message it gets.
import { appendFileSync } from "node:fs";

const mode = process.env.FAKE_ACP ?? "ok";
const log = process.env.FAKE_ACP_LOG;
type Message = { id?: number; method?: string; params?: Record<string, any>; result?: any; error?: any };
const send = (message: object) => process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
const update = (sessionId: string, update: object) => send({ method: "session/update", params: { sessionId, update } });
const waiting = new Map<number, (message: Message) => void>();
let next = 1000;
const ask = (method: string, params: object) => new Promise<Message>(resolve => { const id = next++; waiting.set(id, resolve); send({ id, method, params }); });
let prompting: { id: number; sessionId: string } | undefined;
let loaded = false;

async function prompt(id: number, sessionId: string, text: string) {
  prompting = { id, sessionId };
  const say = (value: string) => update(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: value } });
  if (text.startsWith("STEERED")) { say("Steer received"); send({ id, result: { stopReason: "end_turn" } }); return; }
  if (mode === "crash") { say("partial work before the crash"); setTimeout(() => process.exit(3), 20); return; }
  if (mode === "hang" && loaded) { say(`Resumed report after: ${text.slice(0, 40)}`); send({ id, result: { stopReason: "end_turn" } }); return; }
  if (mode === "hang") { say("working on it"); return; }
  if (mode === "titles" || mode === "titleloop") {
    const prefix = "x".repeat(90); // differs only past the 80 characters a card shows
    for (let i = 0; i < 12; i++) {
      const toolCallId = `p${i}`;
      update(sessionId, { sessionUpdate: "tool_call", toolCallId, title: "bash", kind: "execute", status: "pending" });
      update(sessionId, { sessionUpdate: "tool_call_update", toolCallId, title: `cat ${prefix}${mode === "titles" ? i : ""}`, status: "in_progress" });
      update(sessionId, { sessionUpdate: "tool_call_update", toolCallId, status: "in_progress", _meta: { terminal_output: { data: `value ${i}\n` } } });
      update(sessionId, { sessionUpdate: "tool_call_update", toolCallId, status: "completed" });
    }
    if (mode === "titleloop") return;
    say("Read them all");
    send({ id, result: { stopReason: "end_turn" } });
    return;
  }
  if (mode === "silentwrite") {
    update(sessionId, { sessionUpdate: "tool_call", toolCallId: "w1", title: "write", kind: "edit", status: "pending" });
    update(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "w1", status: "completed", rawInput: { path: "out.txt" } });
    say("Wrote it");
    send({ id, result: { stopReason: "end_turn" } });
    return;
  }
  if (mode === "refuseonce" && text.startsWith("Refused: ")) { say("Done without the shell"); send({ id, result: { stopReason: "end_turn" } }); return; }
  if (mode === "refuse" || mode === "refuseonce") {
    await ask("session/request_permission", { sessionId, toolCall: { toolCallId: "s1", title: "cat f1.txt", kind: "execute" }, options: [{ optionId: "no", name: "Reject", kind: "reject_once" }] });
    send({ id, result: { stopReason: "cancelled" } });
    return;
  }
  if (mode === "terminal" || mode === "loop" || mode === "bare") {
    for (let i = 0; i < 12; i++) {
      const toolCallId = `c${i}`, command = mode === "loop" ? "cat same.txt" : `cat file${i}.txt`;
      update(sessionId, { sessionUpdate: "tool_call", toolCallId, title: "Terminal", kind: "execute", status: "pending", ...(mode === "bare" ? { rawInput: {} } : {}) });
      if (mode !== "bare") {
        update(sessionId, { sessionUpdate: "tool_call_update", toolCallId, rawInput: { command: "cat" } });
        update(sessionId, { sessionUpdate: "tool_call_update", toolCallId, title: command, rawInput: { command, description: `Run ${i + 1} of 12` } });
      }
      update(sessionId, { sessionUpdate: "tool_call_update", toolCallId, status: "completed", content: [{ type: "content", content: { type: "text", text: "ok" } }] });
    }
    if (mode === "loop") return; // the run guard ends this one
    say("Read them all");
    send({ id, result: { stopReason: "end_turn" } });
    return;
  }
  if (mode === "permission") {
    update(sessionId, { sessionUpdate: "tool_call", toolCallId: "t1", title: "Edit a.ts", kind: "edit", status: "pending", rawInput: { path: "a.ts" } });
    const answer = await ask("session/request_permission", {
      sessionId, toolCall: { toolCallId: "t1", title: "Edit a.ts", kind: "edit", rawInput: { path: "a.ts" } },
      options: [{ optionId: "yes", name: "Allow", kind: "allow_once" }, { optionId: "always", name: "Always allow", kind: "allow_always" }, { optionId: "no", name: "Reject", kind: "reject_once" }],
    });
    const outcome = answer.result?.outcome;
    const allowed = outcome?.outcome === "selected" && outcome.optionId === "yes";
    update(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "t1", status: allowed ? "completed" : "failed", content: [{ type: "content", content: { type: "text", text: allowed ? "edited" : "rejected" } }] });
    say(`Permission outcome: ${outcome?.outcome === "selected" ? outcome.optionId : outcome?.outcome}`);
    send({ id, result: { stopReason: "end_turn" } });
    return;
  }
  update(sessionId, { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "Thinking about it" } });
  say("Let me look. ");
  update(sessionId, { sessionUpdate: "plan", entries: [{ content: "Read files", priority: "high", status: "in_progress" }] });
  update(sessionId, { sessionUpdate: "tool_call", toolCallId: "r1", title: "Read README.md", kind: "read", status: "in_progress", rawInput: { path: "README.md" } });
  update(sessionId, { sessionUpdate: "tool_call_update", toolCallId: "r1", status: "completed", content: [{ type: "content", content: { type: "text", text: "file contents" } }] });
  const fs = await ask("fs/read_text_file", { sessionId, path: "/etc/hostname" });
  update(sessionId, { sessionUpdate: "usage_update", used: 1000, size: 200000, cost: { amount: 0.25, currency: "USD" }, cumulativeUsage: { totalTokens: 1500, inputTokens: 1200, outputTokens: 300, cachedReadTokens: 100 } });
  say(`Final report: all good (fs ${fs.error ? `error ${fs.error.code}` : "answered"})`);
  send({ id, result: { stopReason: "end_turn" } });
}

let buffer = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk: string) => {
  buffer += chunk;
  let index;
  while ((index = buffer.indexOf("\n")) >= 0) {
    const line = buffer.slice(0, index);
    buffer = buffer.slice(index + 1);
    if (!line.trim()) continue;
    if (log) appendFileSync(log, `${line}\n`);
    const message = JSON.parse(line) as Message;
    if (message.method === undefined && message.id !== undefined) { waiting.get(message.id)?.(message); waiting.delete(message.id); continue; }
    const params = message.params ?? {};
    switch (message.method) {
      case "initialize": send({ id: message.id, result: { protocolVersion: 1, agentCapabilities: { loadSession: !process.env.FAKE_ACP_NOLOAD }, authMethods: [] } }); break;
      case "session/new": send({ id: message.id, result: { sessionId: `sess-${process.pid}`, configOptions: [
        { id: "model", name: "Model", category: "model", type: "select", currentValue: "default", options: [{ value: "default", name: "Default (Sonnet)" }, { value: "opus", name: "Opus" }, { value: "haiku", name: "Haiku" }] },
        { id: "effort", name: "Effort", category: "thought_level", type: "select", currentValue: "medium", options: [{ group: "levels", options: [{ value: "low" }, { value: "medium" }, { value: "high" }] }] },
      ] } }); break;
      case "session/set_config_option": send({ id: message.id, result: { configOptions: [] } }); break;
      case "session/load":
        loaded = true;
        update(params.sessionId, { sessionUpdate: "user_message_chunk", content: { type: "text", text: "replayed history" } });
        send({ id: message.id, result: {} });
        break;
      case "session/prompt": void prompt(message.id!, params.sessionId, params.prompt?.[0]?.text ?? ""); break;
      case "session/cancel":
        if (prompting) { send({ id: prompting.id, result: { stopReason: "cancelled" } }); prompting = undefined; }
        break;
      default: if (message.id !== undefined) send({ id: message.id, error: { code: -32601, message: "Method not found" } });
    }
  }
});
process.stdin.on("end", () => process.exit(0));
