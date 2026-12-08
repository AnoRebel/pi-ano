// Adapted from pi-automode (MIT, Gagan Devagiri): src/runtime/escape.ts

/**
 * Display-only escaping for what the human approves. Stored rules, requests and logs keep their
 * bytes; only rendering escapes them, so control sequences, bidi overrides, zero-width and other
 * invisible characters can't make a command look like something else.
 */

const NAMED: ReadonlyMap<number, string> = new Map([
  [0x07, "\\a"],
  [0x08, "\\b"],
  [0x09, "\\t"],
  [0x0b, "\\v"],
  [0x0c, "\\f"],
  [0x0d, "\\r"],
  [0x1b, "\\e"],
  [0x7f, "\\x7f"],
]);

// C0/C1 controls, format characters (bidi overrides and isolates, zero-width, word joiner, BOM,
// soft hyphen, tag characters), line/paragraph separators, non-ASCII spaces, Hangul fillers
const HIDDEN = /[\x00-\x1f\x7f-\x9f\p{Cf}\p{Zl}\p{Zp}   -   　ᅟᅠㅤﾠ]/u;

export interface EscapeOptions {
  /** Keep newlines as line breaks (default: escape them as \n). */
  multiline?: boolean;
}

export function escapeTerminal(text: string, options: EscapeOptions = {}): string {
  let out = "";
  for (const ch of text) {
    if (ch === "\n") {
      out += options.multiline ? "\n" : "\\n";
      continue;
    }
    if (!HIDDEN.test(ch)) {
      out += ch;
      continue;
    }
    const cp = ch.codePointAt(0)!;
    out += NAMED.get(cp) ?? (cp > 0xffff ? `\\u{${cp.toString(16)}}` : `\\u${cp.toString(16).padStart(4, "0")}`);
  }
  return out;
}

/** Escaped and kept to one line of at most `max` characters. */
export function escapeOneLine(text: string, max = 200): string {
  const escaped = escapeTerminal(text);
  return escaped.length <= max ? escaped : `${escaped.slice(0, max)}…`;
}

/** True when the text has characters outside printable ASCII: lookalikes the human should know about. */
export const hasNonAscii = (text: string): boolean => /[^\x20-\x7e\n]/.test(text);
