/**
 * Splits a command template into argv without a shell: whitespace separates words, '…' is literal,
 * "…" allows \" and \\, and a backslash outside quotes escapes the next character. No variables, globs,
 * pipes or redirections exist, so nothing in the template can run another program.
 */
export function splitCommand(template: string): string[] {
  const args: string[] = [];
  let current = "", quote: "'" | '"' | undefined, started = false;
  for (let i = 0; i < template.length; i++) {
    const ch = template[i]!;
    if (quote === "'") { if (ch === "'") quote = undefined; else current += ch; continue; }
    if (quote === '"') {
      if (ch === '"') quote = undefined;
      else if (ch === "\\" && (template[i + 1] === '"' || template[i + 1] === "\\")) current += template[++i];
      else current += ch;
      continue;
    }
    if (/\s/.test(ch)) { if (started) { args.push(current); current = ""; started = false; } continue; }
    started = true;
    if (ch === "'" || ch === '"') quote = ch;
    else if (ch === "\\" && i + 1 < template.length) current += template[++i];
    else current += ch;
  }
  if (quote) throw new Error(`unterminated ${quote} quote in command`);
  if (started) args.push(current);
  return args;
}
