/**
 * Open Pi sessions of this user, and one inbox per session: small files under `<agent dir>/pi-ano/sessions`.
 * `<id>.json` says who is open; `<id>.inbox/*.json` are messages it has not read yet.
 */
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, rmdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { agentDir } from "@anorebel/pi-ano-shared";

export interface Peer {
  version: 1; id: string; name: string; cwd: string; pid: number; seenAt: number;
  busy: boolean;
  /** A permission gate (automode) decides that session's calls. */
  gated: boolean;
  /** Takes messages from other sessions. */
  receive: boolean;
}
export interface Letter { version: 1; from: { id: string; name: string; cwd: string }; by: "agent" | "person"; text: string; at: number }
export const MAX_TEXT = 8000;
/** Heartbeats come every 15 s; a Pi frozen by heavy work gets time to come back. */
const ALIVE_MS = 180_000;
const KEEP_MS = 7 * 86_400_000;
const ID = /^[A-Za-z0-9][\w-]{3,127}$/;

export const sessionsRoot = (): string => path.join(agentDir(), "pi-ano", "sessions");
const peerFile = (root: string, id: string) => path.join(root, `${id}.json`);
const inbox = (root: string, id: string) => path.join(root, `${id}.inbox`);
export const slug = (name: string): string => name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "");
/** One line without control characters: names reach the terminal and the model. */
export const cleanName = (name: unknown): string => (typeof name === "string" ? name : "").replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim().slice(0, 60);

function writeFile(file: string, value: unknown): void {
  const temporary = `${file}.${process.pid}.${randomBytes(3).toString("hex")}.tmp`;
  writeFileSync(temporary, JSON.stringify(value), { mode: 0o600 });
  renameSync(temporary, file);
}
export function announce(root: string, peer: Peer): void {
  if (!ID.test(peer.id)) return;
  mkdirSync(root, { recursive: true, mode: 0o700 });
  writeFile(peerFile(root, peer.id), peer);
}
/** Gone from the list; unread messages stay for when the session is opened again. */
export function leave(root: string, id: string): void {
  const peer = readPeer(root, id);
  if (peer?.pid === process.pid) rmSync(peerFile(root, id), { force: true });
}
function readPeer(root: string, id: string): Peer | undefined {
  try {
    const value = JSON.parse(readFileSync(peerFile(root, id), "utf8")) as Partial<Peer> | null;
    if (value?.version !== 1 || value.id !== id || typeof value.pid !== "number" || typeof value.seenAt !== "number") return undefined;
    return { version: 1, id, name: cleanName(value.name) || id.slice(0, 8), cwd: cleanCwd(value.cwd), pid: value.pid, seenAt: value.seenAt,
      busy: value.busy === true, gated: value.gated === true, receive: value.receive !== false };
  } catch { return undefined; }
}
const cleanCwd = (cwd: unknown): string => (typeof cwd === "string" ? cwd : "").replace(/[\p{Cc}\p{Cf}]+/gu, " ").slice(0, 400);
function running(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch (error) { return (error as NodeJS.ErrnoException).code === "EPERM"; }
}
/** Open sessions, by name; records of closed ones and week-old unread messages are removed. */
export function listPeers(root: string, now = Date.now()): Peer[] {
  let files: string[];
  try { files = readdirSync(root); } catch { return []; }
  const peers: Peer[] = [];
  for (const file of files) {
    const id = file.replace(/\.(json|inbox)$/, "");
    if (!ID.test(id)) continue;
    if (file.endsWith(".inbox")) {
      try {
        for (const letter of readdirSync(path.join(root, file))) if (now - statSync(path.join(root, file, letter)).mtimeMs > KEEP_MS) rmSync(path.join(root, file, letter), { force: true });
        if (!existsSync(peerFile(root, id))) rmdirSync(path.join(root, file)); // Only when empty.
      } catch { /* Not empty, or read just now. */ }
    } else if (file.endsWith(".json")) {
      const peer = readPeer(root, id);
      if (peer && now - peer.seenAt < ALIVE_MS && running(peer.pid)) peers.push(peer);
      else if (!peer || !running(peer.pid)) rmSync(path.join(root, file), { force: true });
    }
  }
  return peers.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}
/** One open session by name, ID or ID prefix; never the asking session. */
export function findPeer(root: string, wanted: string, self: string): Peer {
  const peers = listPeers(root).filter(peer => peer.id !== self);
  const text = wanted.trim().replace(/^@/, "");
  const matches = peers.filter(peer => peer.id === text);
  if (!matches.length && slug(text)) matches.push(...peers.filter(peer => slug(peer.name) === slug(text)));
  if (!matches.length && text.length >= 6) matches.push(...peers.filter(peer => peer.id.startsWith(text)));
  if (matches.length === 1) return matches[0]!;
  if (matches.length) throw new Error(`'${text}' names ${matches.length} open sessions; use the ID: ${matches.map(peer => `${peer.id} (${peer.cwd})`).join(", ")}`);
  throw new Error(`No other open session is called '${text}'. ${peers.length ? `Open: ${peers.map(peer => peer.name).join(", ")}` : "No other Pi session is open."}`);
}
export function post(root: string, to: Peer, letter: Letter): void {
  if (!to.receive) throw new Error(`${to.name} does not take messages from other sessions (its setting)`);
  const dir = inbox(root, to.id);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (readdirSync(dir).length >= 50) throw new Error(`${to.name} has 50 unread messages; wait until it reads them`);
  writeFile(path.join(dir, `${String(letter.at).padStart(15, "0")}-${randomBytes(4).toString("hex")}.json`), letter);
}
/** Takes every waiting message, oldest first; each is taken once even by two readers. */
export function collect(root: string, id: string): Letter[] {
  const dir = inbox(root, id), letters: Letter[] = [];
  let files: string[];
  try { files = readdirSync(dir).filter(file => file.endsWith(".json")).sort(); } catch { return letters; }
  for (const file of files) {
    const taken = path.join(dir, `${file}.${process.pid}.taken`);
    try { renameSync(path.join(dir, file), taken); } catch { continue; }
    try {
      const value = JSON.parse(readFileSync(taken, "utf8")) as Partial<Letter> | null;
      if (value?.version === 1 && typeof value.text === "string" && value.text.trim() && typeof value.from?.id === "string" && ID.test(value.from.id)) {
        letters.push({ version: 1, from: { id: value.from.id, name: cleanName(value.from.name) || value.from.id.slice(0, 8), cwd: cleanCwd(value.from.cwd) },
          by: value.by === "person" ? "person" : "agent", text: value.text.slice(0, MAX_TEXT), at: Number(value.at) || Date.now() });
      }
    } catch { /* Not one of ours. */ }
    rmSync(taken, { force: true });
  }
  return letters;
}
