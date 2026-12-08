// A tiny language server over stdio for tests: every line containing BAD is an error, WARN a warning.
// FAKE_LSP=hang never answers; FAKE_LSP=config asks the client for workspace/configuration first.
import { appendFileSync } from "node:fs";

const mode = process.env.FAKE_LSP ?? "ok";
const log = process.env.FAKE_LSP_LOG;
if (log) appendFileSync(log, `start ${process.pid}\n`);
let buffer = Buffer.alloc(0);
const send = (message: object) => {
  const body = JSON.stringify({ jsonrpc: "2.0", ...message });
  process.stdout.write(`Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`);
};
let configured = mode !== "config";
const opened: { uri: string; text: string }[] = [];
const publish = (doc: { uri: string; text: string }) => send({ method: "textDocument/publishDiagnostics", params: { uri: doc.uri, diagnostics: doc.text.split("\n").flatMap((line, index) => {
  const column = Math.max(line.indexOf("BAD"), line.indexOf("WARN"));
  if (column < 0) return [];
  const error = line.includes("BAD");
  return [{ range: { start: { line: index, character: column }, end: { line: index, character: column + 3 } },
    severity: error ? 1 : 2, source: "fake", code: error ? "F1" : "F2", message: error ? "bad thing here" : "suspicious thing" }];
}) } });
type Message = { id?: number; method?: string; params?: { textDocument?: { uri: string; text: string } } };
const handle = (message: Message) => {
  if (mode === "hang") return;
  if (message.method === "initialize") send({ id: message.id, result: { capabilities: { textDocumentSync: 1 } } });
  else if (message.method === "initialized" && !configured) send({ id: 99, method: "workspace/configuration", params: { items: [{}] } });
  else if (message.id === 99 && !message.method) { configured = true; opened.forEach(publish); }
  else if (message.method === "textDocument/didOpen") { const doc = message.params!.textDocument!; opened.push(doc); if (configured) publish(doc); }
  else if (message.method === "shutdown") send({ id: message.id, result: null });
  else if (message.method === "exit") process.exit(0);
};
process.stdin.on("data", (chunk: Buffer) => {
  buffer = Buffer.concat([buffer, chunk]);
  for (;;) {
    const end = buffer.indexOf("\r\n\r\n");
    if (end < 0) return;
    const length = Number(/content-length:\s*(\d+)/i.exec(buffer.subarray(0, end).toString())?.[1]);
    if (buffer.length < end + 4 + length) return;
    const body = buffer.subarray(end + 4, end + 4 + length).toString();
    buffer = buffer.subarray(end + 4 + length);
    handle(JSON.parse(body) as Message);
  }
});
