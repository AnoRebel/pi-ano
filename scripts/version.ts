#!/usr/bin/env bun
/**
 * Applies the pending changesets (every package moves together: `fixed` in
 * .changeset/config.json), sets the root to the same version and refreshes
 * bun.lock. `bun run pack` fails if any version differs.
 *
 *   bun run release:version
 */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..");
const run = (cmd: string[]) => {
  if (Bun.spawnSync(cmd, { cwd: REPO, stdio: ["inherit", "inherit", "inherit"] }).exitCode) process.exit(1);
};

run(["bunx", "changeset", "version"]);
const { version } = await Bun.file(join(REPO, "packages/pi-ano/package.json")).json();
const path = join(REPO, "package.json");
await Bun.write(path, (await Bun.file(path).text()).replace(/"version": "[^"]*"/, `"version": "${version}"`));
run(["bun", "install", "--lockfile-only"]);
console.log(`v${version}`);
