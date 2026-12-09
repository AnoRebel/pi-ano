// Adapted from pi-slate (MIT, Gagan Devagiri)
/**
 * Regenerates packages/ui/themes/ from the catalog in packages/ui/src/theme/catalog.ts.
 * Run `bun scripts/build-themes.ts` after editing the catalog; packages/ui/test/theme.test.ts
 * fails while the committed files differ from what this writes.
 */
import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { THEME_CATALOG, THEME_CREDITS } from "../packages/ui/src/theme/catalog";

export const THEMES_DIR = resolve(import.meta.dir, "../packages/ui/themes");

/** Every file the generator owns, by name. */
export function themeFiles(): Map<string, string> {
  const files = new Map<string, string>();
  for (const item of THEME_CATALOG) files.set(`${item.name}.json`, `${JSON.stringify(item.json, null, 2)}\n`);
  files.set("CREDITS.md", THEME_CREDITS);
  return files;
}

if (import.meta.main) {
  mkdirSync(THEMES_DIR, { recursive: true });
  const files = themeFiles();
  for (const name of readdirSync(THEMES_DIR)) if (!files.has(name)) rmSync(join(THEMES_DIR, name));
  for (const [name, text] of files) writeFileSync(join(THEMES_DIR, name), text);
  console.log(`wrote ${files.size} files to packages/ui/themes`);
}
