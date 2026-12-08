// Adapted from pi-automode (MIT, Gagan Devagiri): src/core/shell.ts
import { accessSync, constants, realpathSync, statSync } from "node:fs";
import { basename, delimiter, isAbsolute, join, relative, resolve } from "node:path";

/**
 * Shell analysis for the gate. Not a full bash parser, but it understands enough to be honest:
 * composition (`;` `&&` `||` `|` `&` newlines, subshells, groups, `if/for/case` words), quoting
 * (`'…'` `"…"` `$'…'` escapes and line continuations), substitutions (`$(…)`, backticks, `<(…)`,
 * `>(…)`, whose commands are analysed too), parameter and brace expansion, globs, `~`, redirects
 * and here-documents. Anything it cannot read exactly is reported as unverifiable, never guessed.
 */

export interface Word {
  /** The word with quotes and escapes removed; expansions are left as written. */
  text: string;
  /** Contains a parameter, command, arithmetic or brace expansion: the real value is unknown. */
  dynamic: boolean;
  /** Contains an unquoted glob character (`*`, `?`, `[`): the shell may expand it. */
  glob: boolean;
  /** Starts with an unquoted `~`. */
  tilde: boolean;
}

export interface Redirect {
  op: string;
  target: Word;
}

export interface SimpleCommand {
  assignments: Word[];
  /** Program and arguments, with leading reserved words (`if`, `then`, `!`, `do`, …) dropped. */
  argv: Word[];
  redirects: Redirect[];
  /** A `for`/`case`/`select`/function header: its words are not a program invocation. */
  header?: boolean;
}

export interface ParsedShell {
  /** Every simple command, including those inside substitutions, subshells and groups. */
  commands: SimpleCommand[];
  /** More than one command, an operator, a redirect, a substitution or a here-document was seen. */
  composed: boolean;
  /** Constructs whose effect could not be read exactly (unterminated quotes, expansions hiding commands). */
  unverifiable: string[];
}

const RESERVED = new Set(["if", "then", "else", "elif", "fi", "do", "done", "while", "until", "!", "{", "}", "time", "coproc", "in", "esac", "[[", "]]"]);
const HEADERS = new Set(["for", "case", "select", "function"]);
const ANSI_SIMPLE: Record<string, string> = { a: "\x07", b: "\b", e: "\x1b", E: "\x1b", f: "\f", n: "\n", r: "\r", t: "\t", v: "\v", "\\": "\\", "'": "'", '"': '"', "?": "?" };

/** Index just past the `)` closing a `(` opened before `start`, honouring quotes and nesting; -1 if unclosed. */
function closeParen(text: string, start: number): number {
  let depth = 1;
  for (let i = start; i < text.length; i++) {
    const c = text[i]!;
    if (c === "\\") i++;
    else if (c === "'") {
      i = text.indexOf("'", i + 1);
      if (i < 0) return -1;
    } else if (c === '"') {
      for (i++; i < text.length && text[i] !== '"'; i++) if (text[i] === "\\") i++;
      if (i >= text.length) return -1;
    } else if (c === "`") {
      for (i++; i < text.length && text[i] !== "`"; i++) if (text[i] === "\\") i++;
      if (i >= text.length) return -1;
    } else if (c === "(") depth++;
    else if (c === ")" && --depth === 0) return i + 1;
  }
  return -1;
}

function closeBrace(text: string, start: number): number {
  let depth = 1;
  for (let i = start; i < text.length; i++) {
    const c = text[i]!;
    if (c === "\\") i++;
    else if (c === "'") {
      i = text.indexOf("'", i + 1);
      if (i < 0) return -1;
    } else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) return i + 1;
  }
  return -1;
}

function closeBacktick(text: string, start: number): number {
  for (let i = start; i < text.length; i++) {
    if (text[i] === "\\") i++;
    else if (text[i] === "`") return i;
  }
  return -1;
}

function decodeAnsiC(body: string): string {
  let out = "";
  for (let i = 0; i < body.length; i++) {
    const c = body[i]!;
    if (c !== "\\" || i + 1 >= body.length) {
      out += c;
      continue;
    }
    const n = body[++i]!;
    if (n in ANSI_SIMPLE) out += ANSI_SIMPLE[n];
    else if (n === "x" || n === "u" || n === "U") {
      const max = n === "x" ? 2 : n === "u" ? 4 : 8;
      const hex = /^[0-9a-fA-F]+/.exec(body.slice(i + 1, i + 1 + max))?.[0] ?? "";
      if (!hex) out += `\\${n}`;
      else {
        out += String.fromCodePoint(Math.min(Number.parseInt(hex, 16), 0x10ffff));
        i += hex.length;
      }
    } else if (/[0-7]/.test(n)) {
      const oct = /^[0-7]{1,3}/.exec(body.slice(i))![0];
      out += String.fromCharCode(Number.parseInt(oct, 8) & 0xff);
      i += oct.length - 1;
    } else if (n === "c" && i + 1 < body.length) out += String.fromCharCode(body.charCodeAt(++i) & 0x1f);
    else out += `\\${n}`;
  }
  return out;
}

const REDIRECT = /^(?:\d+|\{[A-Za-z_][A-Za-z0-9_]*\})?(?:&>>|&>|>>|>\||>&|>|<<<|<<-|<<|<>|<&|<)/;
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*(?:\[[^\]]*\])?\+?=/;

/** Parses a command string into the simple commands bash would run. Never throws. */
export function parseShell(command: string, depth = 0): ParsedShell {
  const out: ParsedShell = { commands: [], composed: false, unverifiable: [] };
  if (depth > 8) {
    out.unverifiable.push("nesting too deep");
    return out;
  }
  let words: Word[] = [];
  let assignments: Word[] = [];
  let redirects: Redirect[] = [];
  let pendingRedirect: string | undefined;
  const heredocs: { delimiter: string; expand: boolean; strip: boolean }[] = [];
  let word: Word | undefined;
  let quotedPart = false;

  const nested = (body: string) => {
    const inner = parseShell(body, depth + 1);
    out.commands.push(...inner.commands);
    out.unverifiable.push(...inner.unverifiable);
    out.composed = true;
  };
  const cur = (): Word => (word ??= { text: "", dynamic: false, glob: false, tilde: false });
  const endWord = () => {
    if (!word) return;
    const done = word;
    const wasQuoted = quotedPart;
    word = undefined;
    quotedPart = false;
    if (pendingRedirect !== undefined) {
      if (pendingRedirect.includes("<<") && !pendingRedirect.includes("<<<")) {
        heredocs.push({ delimiter: done.text, expand: !wasQuoted, strip: pendingRedirect.endsWith("-") });
      }
      redirects.push({ op: pendingRedirect, target: done });
      pendingRedirect = undefined;
      return;
    }
    if (words.length === 0 && ASSIGNMENT.test(done.text) && !done.glob) {
      assignments.push(done);
      return;
    }
    if (words.length === 0 && RESERVED.has(done.text) && !done.dynamic) return;
    words.push(done);
  };
  const endCommand = () => {
    endWord();
    if (pendingRedirect !== undefined) {
      out.unverifiable.push(`redirect ${pendingRedirect} has no target`);
      pendingRedirect = undefined;
    }
    if (words.length || assignments.length || redirects.length) {
      const header = words.length > 0 && HEADERS.has(words[0]!.text);
      out.commands.push({ assignments, argv: words, redirects, ...(header ? { header: true } : {}) });
      // `for x in …; do` and `case … in`: the header is not a program, and `name()` defines one
    }
    words = [];
    assignments = [];
    redirects = [];
  };

  let i = 0;
  const n = command.length;
  while (i < n) {
    const c = command[i]!;
    const atWordStart = word === undefined;

    // here-document bodies start after the newline that ends their command line
    if (c === "\n") endWord();
    if (c === "\n" && heredocs.length) {
      endCommand();
      out.composed = true;
      i++;
      for (const doc of heredocs.splice(0)) {
        const bodyLines: string[] = [];
        let closed = false;
        while (i <= n) {
          const end = command.indexOf("\n", i);
          const line = command.slice(i, end < 0 ? n : end);
          i = end < 0 ? n + 1 : end + 1;
          if ((doc.strip ? line.replace(/^\t+/, "") : line) === doc.delimiter) {
            closed = true;
            break;
          }
          bodyLines.push(line);
          if (end < 0) break;
        }
        if (!closed) out.unverifiable.push(`here-document ${doc.delimiter} is not terminated`);
        const body = bodyLines.join("\n");
        if (doc.expand) scanExpansions(body);
      }
      continue;
    }

    if (c === "\\") {
      if (command[i + 1] === "\n") {
        i += 2;
        continue;
      }
      if (i + 1 >= n) {
        i++;
        continue;
      }
      cur().text += command[i + 1];
      quotedPart = true;
      i += 2;
      continue;
    }
    if (c === "'") {
      const end = command.indexOf("'", i + 1);
      if (end < 0) {
        out.unverifiable.push("unterminated single quote");
        cur().text += command.slice(i + 1);
        break;
      }
      cur().text += command.slice(i + 1, end);
      quotedPart = true;
      i = end + 1;
      continue;
    }
    if (c === "$" && command[i + 1] === "'") {
      let end = i + 2;
      while (end < n && command[end] !== "'") end += command[end] === "\\" ? 2 : 1;
      if (end >= n) {
        out.unverifiable.push("unterminated $'…' quote");
        break;
      }
      cur().text += decodeAnsiC(command.slice(i + 2, end));
      quotedPart = true;
      i = end + 1;
      continue;
    }
    if (c === '"' || (c === "$" && command[i + 1] === '"')) {
      i += c === "$" ? 2 : 1;
      const w = cur();
      quotedPart = true;
      let closed = false;
      while (i < n) {
        const q = command[i]!;
        if (q === '"') {
          closed = true;
          i++;
          break;
        }
        if (q === "\\" && i + 1 < n && '$`"\\\n'.includes(command[i + 1]!)) {
          if (command[i + 1] !== "\n") w.text += command[i + 1];
          i += 2;
          continue;
        }
        if (q === "$" || q === "`") {
          i = expansion(i, w);
          continue;
        }
        w.text += q;
        i++;
      }
      if (!closed) {
        out.unverifiable.push("unterminated double quote");
        break;
      }
      continue;
    }
    if (c === "$" || c === "`") {
      i = expansion(i, cur());
      continue;
    }
    if ((c === "<" || c === ">") && command[i + 1] === "(") {
      const end = closeParen(command, i + 2);
      if (end < 0) {
        out.unverifiable.push("unterminated process substitution");
        break;
      }
      nested(command.slice(i + 2, end - 1));
      const w = cur();
      w.text += command.slice(i, end);
      w.dynamic = true;
      i = end;
      continue;
    }
    if (c === "#" && atWordStart) {
      const end = command.indexOf("\n", i);
      out.composed = true;
      i = end < 0 ? n : end;
      continue;
    }
    if (c === " " || c === "\t") {
      endWord();
      i++;
      continue;
    }
    if (c === "\n" || c === ";" || c === "&" || c === "|" || c === "(" || c === ")") {
      // `&>` and `>&` are redirects, handled below; a digit word before `>` is an fd
      if (c === "&" && command[i + 1] === ">") {
        endWord();
        const op = REDIRECT.exec(command.slice(i))![0];
        pendingRedirect = op;
        out.composed = true;
        i += op.length;
        continue;
      }
      // `name() { …; }` defines a function: what follows is its body, still analysed
      if (c === "(" && command[i + 1] === ")" && word && !quotedPart) {
        endWord();
        words.unshift({ text: "function", dynamic: false, glob: false, tilde: false });
        endCommand();
        out.composed = true;
        i += 2;
        continue;
      }
      if (c === "(" && word && /=$/.test(word.text)) {
        // array assignment a=( … ): the elements are words, analysed like arguments
        const end = closeParen(command, i + 1);
        if (end < 0) {
          out.unverifiable.push("unterminated array assignment");
          break;
        }
        const inner = parseShell(command.slice(i + 1, end - 1), depth + 1);
        out.commands.push(...inner.commands.filter((cmd) => cmd.argv.length === 0));
        out.unverifiable.push(...inner.unverifiable);
        if (inner.commands.some((cmd) => cmd.argv.some((arg) => arg.dynamic))) word.dynamic = true;
        word.text += command.slice(i, end);
        i = end;
        continue;
      }
      endCommand();
      out.composed = true;
      i++;
      continue;
    }
    if ((c === "<" || c === ">") || (/\d/.test(c) && atWordStart && /^\d+[<>]/.test(command.slice(i))) || (c === "{" && atWordStart && /^\{[A-Za-z_][A-Za-z0-9_]*\}[<>]/.test(command.slice(i)))) {
      endWord();
      const op = REDIRECT.exec(command.slice(i))?.[0];
      if (op) {
        pendingRedirect = op;
        out.composed = true;
        i += op.length;
        continue;
      }
    }
    const w = cur();
    if (atWordStart && c === "~") w.tilde = true;
    if (c === "*" || c === "?" || (c === "[" && /^\[[^\s]*\]/.test(command.slice(i)))) w.glob = true;
    // brace expansion {a,b} / {1..3}; a lone `{` or `}` is a reserved word handled at endWord
    if (c === "{" && !(atWordStart && (i + 1 >= n || /\s/.test(command[i + 1]!)))) {
      const end = closeBrace(command, i + 1);
      const inner = end < 0 ? "" : command.slice(i + 1, end - 1);
      if (end > 0 && (inner.includes(",") || inner.includes(".."))) w.dynamic = true;
    }
    w.text += c;
    i++;
  }
  endCommand();
  if (pendingRedirect !== undefined) out.unverifiable.push("redirect without target");
  if (heredocs.length) out.unverifiable.push("here-document without body");
  if (out.commands.length > 1) out.composed = true;
  return out;

  /** An unquoted here-document body: only `$` and backticks are special; their commands are analysed. */
  function scanExpansions(body: string): void {
    for (let k = 0; k < body.length; k++) {
      const ch = body[k];
      if (ch === "\\") {
        k++;
        continue;
      }
      if (ch === "`") {
        const end = closeBacktick(body, k + 1);
        if (end < 0) return void out.unverifiable.push("unterminated backtick in here-document");
        nested(body.slice(k + 1, end).replace(/\\([`$\\])/g, "$1"));
        k = end;
      } else if (ch === "$" && body[k + 1] === "(") {
        const arithmetic = body[k + 2] === "(";
        const end = closeParen(body, k + 2);
        if (end < 0) return void out.unverifiable.push("unterminated substitution in here-document");
        const inner = body.slice(k + 2, end - 1);
        if (arithmetic) {
          if (/\$|`/.test(inner)) out.unverifiable.push("arithmetic expansion contains expansions");
        } else nested(inner);
        k = end - 1;
      } else if (ch === "$" && body[k + 1] === "{") {
        const end = closeBrace(body, k + 2);
        if (end < 0) return void out.unverifiable.push("unterminated parameter expansion in here-document");
        if (/\$|`|<\(|>\(/.test(body.slice(k + 2, end - 1))) out.unverifiable.push("parameter expansion contains expansions");
        k = end - 1;
      }
    }
  }

  /** Reads `$…` or a backtick at `at`, appends it to `w` as dynamic text, analyses any command inside. */
  function expansion(at: number, w: Word): number {
    if (command[at] === "`") {
      w.dynamic = true;
      const end = closeBacktick(command, at + 1);
      if (end < 0) {
        out.unverifiable.push("unterminated backtick");
        w.text += command.slice(at);
        return n;
      }
      nested(command.slice(at + 1, end).replace(/\\([`$\\])/g, "$1"));
      w.text += command.slice(at, end + 1);
      return end + 1;
    }
    const next = command[at + 1];
    if (next === "(" || next === "{" || /[A-Za-z0-9_@*#?$!-]/.test(next ?? "")) w.dynamic = true;
    if (next === "(" && command[at + 2] === "(") {
      const end = closeParen(command, at + 3);
      if (end < 0 || command[end] !== ")") {
        out.unverifiable.push("unterminated arithmetic expansion");
        return n;
      }
      const body = command.slice(at + 3, end - 1);
      if (/\$|`/.test(body)) out.unverifiable.push("arithmetic expansion contains expansions");
      w.text += command.slice(at, end + 1);
      return end + 1;
    }
    if (next === "(") {
      const end = closeParen(command, at + 2);
      if (end < 0) {
        out.unverifiable.push("unterminated command substitution");
        return n;
      }
      nested(command.slice(at + 2, end - 1));
      w.text += command.slice(at, end);
      return end;
    }
    if (next === "{") {
      const end = closeBrace(command, at + 2);
      if (end < 0) {
        out.unverifiable.push("unterminated parameter expansion");
        return n;
      }
      const body = command.slice(at + 2, end - 1);
      if (/\$|`|<\(|>\(/.test(body)) out.unverifiable.push("parameter expansion contains expansions");
      w.text += command.slice(at, end);
      return end;
    }
    const name = /^(?:[A-Za-z_][A-Za-z0-9_]*|[0-9@*#?$!-])/.exec(command.slice(at + 1))?.[0];
    if (name) {
      w.text += `$${name}`;
      return at + 1 + name.length;
    }
    // a lone `$` is literal
    w.text += "$";
    return at + 1;
  }
}

// Programs that run their arguments as another command, with the options that take a value.
const WRAPPERS: Record<string, { valued: RegExp; skipFirst?: boolean }> = {
  sudo: { valued: /^-[ugpChDrtUT]$/ },
  doas: { valued: /^-[uC]$/ },
  env: { valued: /^-[uCS]$|^--(?:unset|chdir|split-string)$/ },
  command: { valued: /^$/ },
  builtin: { valued: /^$/ },
  exec: { valued: /^-a$/ },
  nohup: { valued: /^$/ },
  time: { valued: /^-[fo]$/ },
  nice: { valued: /^-n$/ },
  ionice: { valued: /^-[cnp]$/ },
  timeout: { valued: /^-[sk]$/, skipFirst: true },
  stdbuf: { valued: /^-[ioe]$/ },
  xargs: { valued: /^-[IiLlnPsdEa]$/ },
  setsid: { valued: /^$/ },
  chrt: { valued: /^$/, skipFirst: true },
  taskset: { valued: /^$/, skipFirst: true },
  watch: { valued: /^-[ndq]$/ },
  unbuffer: { valued: /^$/ },
};
const SHELLS = new Set(["sh", "bash", "zsh", "dash", "ksh", "mksh", "fish", "busybox"]);

export interface Invocation {
  /** argv with wrappers (sudo, env, xargs, timeout…) removed; argv[0] is the program as written. */
  argv: Word[];
  redirects: Redirect[];
  /** The wrappers that were removed, outermost first. */
  wrappers: string[];
}

/** Command strings run by `bash -c`, `eval`, `env -S` or `find -exec`, analysed as commands too. */
export interface Expanded {
  invocations: Invocation[];
  unverifiable: string[];
}

const literal = (word: Word): boolean => !word.dynamic && !word.glob && !word.tilde;

/** Every program the command would start, with wrappers and nested command strings unfolded. */
export function invocations(parsed: ParsedShell, depth = 0): Expanded {
  const result: Expanded = { invocations: [], unverifiable: [...parsed.unverifiable] };
  for (const command of parsed.commands) {
    if (command.header || command.argv.length === 0) continue;
    unwrap(command.argv, command.redirects, [], depth, result);
  }
  return result;
}

function unwrap(argv: Word[], redirects: Redirect[], wrappers: string[], depth: number, result: Expanded): void {
  let args = argv;
  const used = [...wrappers];
  for (let guard = 0; guard < 16 && args.length > 0; guard++) {
    const program = args[0]!;
    if (!literal(program)) break;
    const name = basename(program.text);
    const spec = WRAPPERS[name];
    if (!spec) break;
    used.push(name);
    let k = 1;
    while (k < args.length && args[k]!.text.startsWith("-") && args[k]!.text !== "-") {
      const flag = args[k]!.text;
      if (flag === "--") {
        k++;
        break;
      }
      if (name === "env" && /^(?:-S|--split-string)(?:=|$)/.test(flag)) {
        const value = flag.includes("=") ? flag.slice(flag.indexOf("=") + 1) : args[k + 1]?.text ?? "";
        const word = flag.includes("=") ? args[k]! : args[k + 1];
        if (word && !literal(word)) result.unverifiable.push("env -S with an expanded string");
        else nestedString(value, used, depth, result);
        return;
      }
      k += spec.valued.test(flag) ? 2 : 1;
    }
    if (name === "env") while (k < args.length && ASSIGNMENT.test(args[k]!.text)) k++;
    if (spec.skipFirst) k++;
    args = args.slice(k);
  }
  if (args.length === 0) return;
  result.invocations.push({ argv: args, redirects, wrappers: used });

  const program = args[0]!;
  const name = literal(program) ? basename(program.text) : "";
  // shells and eval run a string as a command
  if (SHELLS.has(name)) {
    const c = args.findIndex((arg, index) => index > 0 && /^-[a-zA-Z]*c[a-zA-Z]*$/.test(arg.text));
    if (c > 0) {
      const body = args[c + 1];
      if (!body) return;
      if (!literal(body) && body.dynamic) result.unverifiable.push(`${name} -c with an expanded command string`);
      else nestedString(body.text, used, depth, result);
    }
  } else if (name === "eval") {
    const rest = args.slice(1);
    if (rest.some((arg) => arg.dynamic)) result.unverifiable.push("eval with an expanded argument");
    else nestedString(rest.map((arg) => arg.text).join(" "), used, depth, result);
  } else if (name === "find") {
    for (let k = 1; k < args.length; k++) {
      if (!/^-(?:exec|execdir|ok|okdir)$/.test(args[k]!.text)) continue;
      const end = args.findIndex((arg, index) => index > k && (arg.text === ";" || arg.text === "+"));
      const inner = args.slice(k + 1, end < 0 ? args.length : end);
      if (inner.length) unwrap(inner, [], [...used, "find"], depth + 1, result);
    }
  }
}

function nestedString(text: string, wrappers: string[], depth: number, result: Expanded): void {
  if (depth > 4) {
    result.unverifiable.push("nested command strings too deep");
    return;
  }
  const inner = invocations(parseShell(text), depth + 1);
  result.unverifiable.push(...inner.unverifiable);
  for (const invocation of inner.invocations) result.invocations.push({ ...invocation, wrappers: [...wrappers, ...invocation.wrappers] });
}

/** Invisible, bidirectional and format characters that make displayed text differ from what runs. */
export const INVISIBLE = /[\p{Cf}\p{Zl}\p{Zp}\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000\u3164\uffa0\u115f\u1160]/u;

/** Texts a deny rule is matched against for one invocation: normalised and as written. */
export function invocationTexts(invocation: Invocation): string[] {
  const args = invocation.argv.map((word) => word.text);
  const redirects = invocation.redirects.map((r) => `${r.op.replace(/^\d+/, "")} ${r.target.text}`);
  const program = args[0] ?? "";
  const named = [basename(program), ...args.slice(1), ...redirects].join(" ");
  const asWritten = [program, ...args.slice(1), ...redirects].join(" ");
  const wrapped = [...invocation.wrappers, asWritten].join(" ");
  const texts = new Set([named, asWritten, wrapped]);
  // lookalikes and invisible characters: matching more is safe for deny rules
  for (const text of [...texts]) texts.add(text.normalize("NFKC").replace(new RegExp(INVISIBLE.source, "gu"), ""));
  return [...texts];
}

// ---- verified read-only commands (routine in Ask risky) ----

interface ProgramSpec {
  /** Allowed option words; null means none. */
  flags: RegExp | null;
  operands: "none" | "paths" | "strings";
}

/**
 * Read-only programs whose every option here is free of writes, program execution or output files.
 * Excluded on purpose: sort (-o, --compress-program), date (sets the clock), diff/patch, grep/rg
 * (helpers, -r over secrets), find (-exec, -delete), tr/cut, sed/awk.
 */
const PROGRAMS: Readonly<Record<string, ProgramSpec>> = {
  cat: { flags: /^-[nbetvAsE]+$/, operands: "paths" },
  ls: { flags: /^-[aAlhdFRrtS1iGnop]+$/, operands: "paths" },
  head: { flags: /^-(?:\d+|[nc]\d*|[qv])$|^--(?:lines|bytes)=\d+$/, operands: "paths" },
  tail: { flags: /^-(?:\d+|[nc]\d*|[qvf])$|^--(?:lines|bytes)=\d+$/, operands: "paths" },
  wc: { flags: /^-[lwcmL]+$/, operands: "paths" },
  file: { flags: /^-[bhiLz]+$/, operands: "paths" },
  stat: { flags: /^-[Lt]+$/, operands: "paths" },
  du: { flags: /^-(?:[ahsckmLx]+|d\d+)$/, operands: "paths" },
  df: { flags: /^-[hkTPia]+$/, operands: "paths" },
  pwd: { flags: /^-[LP]$/, operands: "none" },
  echo: { flags: /^-[neE]+$/, operands: "strings" },
  printf: { flags: null, operands: "strings" },
  which: { flags: /^-a$/, operands: "strings" },
  whoami: { flags: null, operands: "none" },
  hostname: { flags: null, operands: "none" },
  uname: { flags: /^-[amnrsvpio]+$/, operands: "none" },
  basename: { flags: null, operands: "strings" },
  dirname: { flags: null, operands: "strings" },
  true: { flags: null, operands: "none" },
  false: { flags: null, operands: "none" },
  git: { flags: null, operands: "strings" },
};

const GIT_READ = new Set(["status", "diff", "log", "show", "rev-parse", "ls-files", "ls-tree", "blame"]);
// git flags that only shape output; anything else (--output, --no-index, --contents, -c, --ext-diff…) asks
const GIT_FLAGS = new Set(["--stat", "--shortstat", "--numstat", "--oneline", "--short", "--long", "--branch", "--name-only", "--name-status", "--cached", "--staged", "--porcelain", "--graph", "--decorate", "--all", "--patch", "--no-color", "--color", "--abbrev-commit", "--reverse", "-s", "-b", "-p", "-u"]);

/**
 * Executables must resolve (after symlinks) under a system prefix: a `cat` in ~/bin, /tmp or the
 * workspace is not cat. Ubuntu's distribution-owned uutils lives under /usr/lib/cargo/bin/coreutils.
 */
// Root-owned only: /usr/local and Homebrew prefixes are often writable by the user, so not proof.
export const TRUSTED_PREFIXES = ["/bin", "/usr/bin", "/sbin", "/usr/sbin", "/usr/lib/cargo/bin/coreutils", "/run/current-system/sw/bin", "/nix/store"];

const within = (root: string, path: string): boolean => {
  const rel = relative(root, path);
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${"/"}`) && !isAbsolute(rel));
};

export interface Resolved {
  /** The path the shell would run, before symlinks. */
  candidate: string;
  /** Its realpath. */
  real: string;
}

/** Resolves a program word the way bash does: a word with `/` is a path, otherwise PATH order. */
export function resolveProgram(word: string, cwd: string, envPath: string): Resolved | undefined {
  const candidates = word.includes("/")
    ? [resolve(cwd, word)]
    : envPath.split(delimiter).map((dir) => join(dir === "" ? cwd : resolve(cwd, dir), word));
  for (const candidate of candidates) {
    try {
      if (!statSync(candidate).isFile()) continue;
      accessSync(candidate, constants.X_OK);
      return { candidate, real: realpathSync(candidate) };
    } catch {
      // not here: keep looking, as bash does
    }
  }
  return undefined;
}

/** Pi runs bash with `<agentDir>/bin` prepended to PATH unless it is already there. */
export function piShellPath(env: NodeJS.ProcessEnv, agentDir: string): string {
  const key = Object.keys(env).find((name) => name.toLowerCase() === "path") ?? "PATH";
  const current = env[key] ?? "";
  const bin = join(agentDir, "bin");
  return current.split(delimiter).filter(Boolean).includes(bin) ? current : [bin, current].filter(Boolean).join(delimiter);
}

export interface ReadOnlyContext {
  cwd: string;
  /** The canonical workspace root. */
  workspace: string;
  agentDir: string;
  env?: NodeJS.ProcessEnv;
  /** Pi's shellCommandPrefix or shellPath is set: aliases or another shell may change what runs. */
  shellCustomized?: boolean;
  /** True when a path operand is a safe workspace read (inside, not secret, not hard-linked). */
  safePath(path: string): boolean;
}

export type ReadOnlyVerdict = { ok: true; program: string; executable: string } | { ok: false; reason: string };

/**
 * A command runs without asking in Ask risky only when every fact is established: one simple
 * command, no expansion, glob, `~`, redirect, assignment or invisible character; the program
 * resolves through the same PATH Pi's bash uses to a realpath under a system prefix with the same
 * name; every option is on that program's read-only list; every path operand is a safe read
 * inside the workspace. Interpreters, package managers and anything else are never routine.
 */
export function verifyReadOnly(command: string, ctx: ReadOnlyContext): ReadOnlyVerdict {
  const fail = (reason: string): ReadOnlyVerdict => ({ ok: false, reason });
  const env = ctx.env ?? process.env;
  if (!command.trim()) return fail("empty command");
  if (ctx.shellCustomized) return fail("Pi's shell prefix or shell path can change what runs");
  if (env.BASH_ENV || env.ENV) return fail("BASH_ENV/ENV runs startup commands");
  if (Object.keys(env).some((key) => key.startsWith("BASH_FUNC_"))) return fail("exported shell functions can shadow programs");
  if (INVISIBLE.test(command) || /[\x00-\x08\x0b-\x1f\x7f-\x9f]/.test(command)) return fail("invisible or control characters");
  const parsed = parseShell(command);
  if (parsed.unverifiable.length) return fail(parsed.unverifiable[0]!);
  if (parsed.composed || parsed.commands.length !== 1) return fail("composition, substitution or redirection");
  const [only] = parsed.commands;
  if (!only || only.header || only.assignments.length || only.redirects.length || only.argv.length === 0) return fail("not a plain command");
  if (/^\s*[!{]|\b(?:if|then|do|while|until)\s/.test(command)) return fail("shell keywords");
  for (const word of only.argv) {
    if (word.dynamic) return fail("expansion");
    if (word.glob) return fail("glob");
    if (word.tilde) return fail("~ expansion");
  }
  const [program, ...args] = only.argv.map((word) => word.text);
  const name = basename(program!);
  const spec = PROGRAMS[name];
  if (!spec) return fail(`${name} is not a verified read-only program`);

  const resolved = resolveProgram(program!, ctx.cwd, piShellPath(env, ctx.agentDir));
  if (!resolved) return fail(`${program} does not resolve to an executable`);
  if (within(ctx.workspace, resolved.candidate) || within(ctx.workspace, resolved.real)) return fail(`${program} resolves inside the workspace`);
  if (!TRUSTED_PREFIXES.some((prefix) => within(prefix, resolved.real))) return fail(`${program} resolves outside the system directories (${resolved.real})`);
  // a symlink to another program (./cat -> /bin/rm) is that other program; multi-call coreutils
  // and Ubuntu's gnu-prefixed coreutils (/usr/bin/true -> gnutrue) are fine
  const realName = basename(resolved.real);
  if (realName !== name && realName !== `gnu${name}` && !/^(?:coreutils|busybox|uutils)$/.test(realName)) {
    return fail(`${program} is really ${realName}`);
  }

  if (name === "git") {
    const [sub, ...rest] = args;
    if (!sub || !GIT_READ.has(sub)) return fail("git subcommand is not read-only");
    if (!gitRepo(ctx.cwd)) return fail("git outside a repository root");
    for (const arg of rest) {
      if (arg.startsWith("-")) {
        if (GIT_FLAGS.has(arg) || /^-n?\d+$/.test(arg) || /^--(?:max-count|format|pretty|since|until|author)=[\w.:%-]*$/.test(arg)) continue;
        return fail(`git option ${arg} is not on the read-only list`);
      }
      // <rev>:<path> reads that path's content
      if (!ctx.safePath(arg.includes(":") ? arg.slice(arg.indexOf(":") + 1) : arg)) return fail(`operand ${arg} is not a safe workspace path`);
    }
    return { ok: true, program: name, executable: resolved.real };
  }

  const operands: string[] = [];
  for (const arg of args) {
    if (arg.startsWith("-") && arg !== "-") {
      if (!spec.flags?.test(arg)) return fail(`option ${arg} is not on ${name}'s read-only list`);
    } else operands.push(arg);
  }
  if (spec.operands === "none" && operands.length) return fail(`${name} takes no operands here`);
  if (spec.operands === "paths") {
    for (const operand of operands) if (!ctx.safePath(operand)) return fail(`operand ${operand} is not a safe workspace path`);
  }
  return { ok: true, program: name, executable: resolved.real };
}

function gitRepo(cwd: string): boolean {
  try {
    return statSync(join(cwd, ".git")).isDirectory() || statSync(join(cwd, ".git")).isFile();
  } catch {
    return false;
  }
}
