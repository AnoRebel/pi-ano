#!/usr/bin/env bun
/**
 * Packs every public package with `bun pm pack` (which resolves `workspace:`
 * versions) into a directory, and fails if a tarball's package.json still holds
 * one: npm would publish it uninstallable. Each tarball gets the root LICENSE
 * (MIT needs its notice shipped) and, where a package has none, a README
 * pointing at the repository. Fails too if any package or the root is on a
 * different version. The Release workflow publishes these tarballs.
 *
 *   bun run pack [dir]   (default `.packs`), after `bun run build`
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..");

/** Adds the LICENSE and a README to a package that has none; returns the files added. */
export function addDocs(cwd: string, pkg: { name: string; description?: string }): string[] {
  const added = [join(cwd, "LICENSE"), join(cwd, "README.md")].filter((file) => !existsSync(file));
  if (added.includes(join(cwd, "LICENSE"))) copyFileSync(join(REPO, "LICENSE"), join(cwd, "LICENSE"));
  if (added.includes(join(cwd, "README.md"))) {
    writeFileSync(
      join(cwd, "README.md"),
      `# ${pkg.name}\n\n${pkg.description ?? ""}\n\nPart of [pi-ano](https://github.com/AnoRebel/pi-ano), a toolkit for Pi Coding Agent. Install it with \`pi install npm:${pkg.name}\`.\n\nMIT License\n`,
    );
  }
  return added;
}

/** Public packages: directory and package.json. */
export async function publicPackages(): Promise<{ cwd: string; pkg: Record<string, any> }[]> {
  const out = [];
  for (const dir of readdirSync(join(REPO, "packages")).sort()) {
    const cwd = join(REPO, "packages", dir);
    if (!existsSync(join(cwd, "package.json"))) continue;
    const pkg = await Bun.file(join(cwd, "package.json")).json();
    if (!pkg.private) out.push({ cwd, pkg });
  }
  return out;
}

if (import.meta.main) {
  const out = resolve(process.argv[2] ?? join(REPO, ".packs"));
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });

  const UNRESOLVED = /"(?:catalog|workspace):/;
  const failures: string[] = [];
  const packages = await publicPackages();
  const versions = new Map<string, string>();
  const root = await Bun.file(join(REPO, "package.json")).json();
  versions.set(root.name, root.version);
  for (const { pkg } of packages) versions.set(pkg.name, pkg.version);
  if (new Set(versions.values()).size > 1)
    failures.push(`versions differ: ${[...versions].map(([n, v]) => `${n}@${v}`).join(", ")}`);
  for (const { cwd, pkg } of packages) {
    const added = addDocs(cwd, pkg);
    const packed = Bun.spawnSync(["bun", "pm", "pack", "--destination", out, "--quiet"], { cwd });
    for (const file of added) rmSync(file);
    if (packed.exitCode) {
      failures.push(`${pkg.name}: bun pm pack failed\n${packed.stderr}`);
      continue;
    }
    const tarball = join(out, packed.stdout.toString().trim().split("\n").pop()!.split("/").pop()!);
    const manifest = Bun.spawnSync(["tar", "-xOzf", tarball, "package/package.json"]).stdout.toString();
    const listing = Bun.spawnSync(["tar", "-tzf", tarball]).stdout.toString().split("\n");
    const entries = [...(pkg.pi?.extensions ?? []), pkg.main, ...Object.values(pkg.bin ?? {})].filter(Boolean) as string[];
    const missing = entries.find((entry) => !listing.includes(`package/${entry.replace(/^\.\//, "")}`));
    if (UNRESOLVED.test(manifest)) failures.push(`${pkg.name}: unresolved ${manifest.match(UNRESOLVED)![0]}`);
    else if (!listing.includes("package/LICENSE")) failures.push(`${pkg.name}: no LICENSE in the tarball`);
    else if (missing) failures.push(`${pkg.name}: ${missing} is not in the tarball (run bun run build)`);
    else if (listing.some((file) => /\.(test|spec)\.|tsbuildinfo|\.env/.test(file))) failures.push(`${pkg.name}: tests or local files in the tarball`);
    else console.log(`${pkg.name}@${pkg.version}  ${tarball}`);
  }

  if (failures.length) {
    console.error(`\nUnpublishable tarballs:\n${failures.map((f) => `  ${f}`).join("\n")}`);
    process.exit(1);
  }
}
