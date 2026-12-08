#!/usr/bin/env bun
/**
 * Writes a jsr.json next to each public package's package.json for
 * `jsr publish`: the same name and version, its built JavaScript entry points
 * (exports, else main, else its pi extensions), and its files. Run by the JSR
 * workflow after `bun run build`, in a checkout it throws away (it rewrites
 * package.json and adds LICENSE and README).
 *
 * JSR builds the module graph on its server, without node_modules, from
 * package.json's dependencies, so `workspace:` versions are resolved here, as
 * `bun pm pack` does for npm, and peers (the Pi host modules) are listed as
 * dependencies too: Pi supplies its own copies at runtime either way.
 */
import { existsSync, readFileSync, rmSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { addDocs, publicPackages } from "./pack.ts";

type Target = string | { import?: string; default?: string };
const JS = /\.(?:m?js|ts)$/;

const packages = await publicPackages();
const versions = Object.fromEntries(packages.map(({ pkg }) => [pkg.name, pkg.version]));

/** `workspace:*|^|~` as npm reads it: the package's own version, with that prefix. */
function resolveVersion(name: string, spec: string): string {
  if (!spec.startsWith("workspace:")) return spec;
  if (!versions[name]) throw new Error(`${name}: can't resolve ${spec}`);
  return `${spec.slice(10).replace("*", "")}${versions[name]}`;
}

/** `^<major>.0.0` of the copy of an npm package that `cwd` resolves (Bun's installs are isolated). */
function installedMajor(name: string, cwd: string): string {
  let dir = dirname(Bun.resolveSync(name, cwd));
  for (;;) {
    const manifest = join(dir, "package.json");
    if (existsSync(manifest)) {
      const { name: found, version } = JSON.parse(readFileSync(manifest, "utf8"));
      if (found === name) return `^${String(version).split(".")[0]}.0.0`;
    }
    if (dirname(dir) === dir) throw new Error(`${name}: no installed package.json from ${cwd}`);
    dir = dirname(dir);
  }
}

/** The package's JavaScript entry points, as JSR exports. */
export function entryPoints(pkg: Record<string, any>): Record<string, string> {
  const exports: Record<string, string> = {};
  for (const [path, target] of Object.entries((pkg.exports ?? {}) as Record<string, Target>)) {
    const file = typeof target === "string" ? target : (target.import ?? target.default);
    if (file && !path.includes("*") && JS.test(file) && !file.endsWith(".d.ts")) exports[path] = file;
  }
  if (Object.keys(exports).length) return exports;
  if (typeof pkg.main === "string") return { ".": pkg.main };
  const extensions = (pkg.pi?.extensions ?? []) as string[];
  extensions.forEach((file, i) => {
    exports[i === 0 ? "." : `./${basename(file).replace(JS, "")}`] = file;
  });
  return exports;
}

if (import.meta.main) {
  for (const { cwd, pkg } of packages) {
    const exports = entryPoints(pkg);
    if (!Object.keys(exports).length) {
      rmSync(join(cwd, "jsr.json"), { force: true });
      console.log(`${pkg.name}: no JavaScript entrypoints, not on JSR`);
      continue;
    }
    addDocs(cwd, pkg); // kept: the workflow's checkout is thrown away
    // JSR needs one bounded range per npm import, so an open peer range (`*`, `>=1 <2`, `a || b`)
    // becomes the installed major: `^<major>.0.0`.
    for (const [name, spec] of Object.entries((pkg.peerDependencies ?? {}) as Record<string, string>)) {
      (pkg.dependencies ??= {})[name] = spec === "*" || /[<>|\s]/.test(spec) ? installedMajor(name, cwd) : spec;
    }
    for (const key of ["dependencies", "peerDependencies", "optionalDependencies"] as const) {
      for (const [name, spec] of Object.entries((pkg[key] ?? {}) as Record<string, string>)) pkg[key][name] = resolveVersion(name, spec);
    }
    delete pkg.devDependencies;
    await Bun.write(join(cwd, "package.json"), `${JSON.stringify(pkg, null, 2)}\n`);
    await Bun.write(
      join(cwd, "jsr.json"),
      `${JSON.stringify(
        {
          name: pkg.name,
          version: pkg.version,
          license: "MIT",
          exports,
          publish: { include: [...(pkg.files ?? []), "LICENSE", "README.md"] },
        },
        null,
        2,
      )}\n`,
    );
    console.log(`${pkg.name}: jsr.json (${Object.keys(exports).join(", ")})`);
  }
}
