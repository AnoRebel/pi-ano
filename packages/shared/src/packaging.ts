import { builtinModules } from "node:module";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const HOST_MODULES = new Set([
  "@earendil-works/pi-ai",
  "@earendil-works/pi-agent-core",
  "@earendil-works/pi-coding-agent",
  "@earendil-works/pi-tui",
  "typebox",
]);

export interface ManifestFiles {
  hasDist: boolean;
}

export interface RepoIssue {
  pkg: string;
  issue: string;
}

type Manifest = Record<string, unknown>;

const object = (value: unknown): Record<string, string> =>
  value && typeof value === "object" ? (value as Record<string, string>) : {};

const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : []);

/** Checks one package manifest. `pkgDir` is the display name, usually the folder. */
export function checkManifest(pkgDir: string, manifest: Manifest, files: ManifestFiles): string[] {
  const issues: string[] = [];
  const dependencies = object(manifest.dependencies);
  const peers = object(manifest.peerDependencies);
  const pi = object(manifest.pi);
  const extensions = strings(pi.extensions);

  for (const name of Object.keys(dependencies)) {
    if (HOST_MODULES.has(name)) issues.push(`${pkgDir}: host module ${name} must be a peerDependency, not a dependency`);
  }
  for (const [name, range] of Object.entries(peers)) {
    if (HOST_MODULES.has(name) && range !== "*") issues.push(`${pkgDir}: peer ${name} must use the wildcard range`);
  }

  if (manifest.private === true) {
    if (extensions.length > 0 && !files.hasDist) issues.push(`${pkgDir}: pi extensions declared but dist is missing`);
    return issues;
  }

  if (!manifest.license) issues.push(`${pkgDir}: missing license`);
  if (!strings(manifest.files).includes("dist")) issues.push(`${pkgDir}: files must include dist`);
  // a library (no pi manifest) is still publishable when it has an entry point
  if (extensions.length === 0 && !manifest.main && !manifest.bin && !manifest.exports) {
    issues.push(`${pkgDir}: missing pi manifest extensions or an entry point`);
  }
  for (const entry of extensions) {
    if (!entry.startsWith("./dist/")) issues.push(`${pkgDir}: pi extension ${entry} must point into dist`);
  }
  if (extensions.length > 0 && !strings(manifest.keywords).includes("pi-package")) issues.push(`${pkgDir}: missing pi-package keyword`);
  if (!files.hasDist) issues.push(`${pkgDir}: dist is missing`);
  return issues;
}

const DYNAMIC_CALL = /(?:^|[^\w$.])(import|require)\s*\(\s*([^)]*?)\s*\)/g;
const LITERAL = /^["'][^"']+["']$/;
const USER_CODE = "// packaging: user code, loaded at runtime";

/**
 * Finds dynamic import or require calls that an ahead-of-time bundler cannot follow.
 * shortcut: regex-based, so a string or comment that looks like a call is reported too;
 * upgrade to an AST scan if false positives become a problem.
 */
export function scanImports(source: string): string[] {
  const issues: string[] = [];
  for (const match of source.matchAll(DYNAMIC_CALL)) {
    const kind = match[1];
    const argument = match[2] ?? "";
    // A file the user supplies (a workflow script) can only be imported by a computed specifier; the line says so.
    const end = source.indexOf("\n", match.index);
    if (source.slice(source.lastIndexOf("\n", match.index) + 1, end < 0 ? undefined : end).includes(USER_CODE)) continue;
    if (!LITERAL.test(argument)) issues.push(`${kind}(${argument}) must use a literal specifier`);
  }
  return issues;
}

const STATIC_IMPORT = /(?:^|[\s;])(?:import|export)\s[^"';]*?from\s*["']([^"']+)["']|(?:^|[\s;])import\s*["']([^"']+)["']|import\s*\(\s*["']([^"']+)["']\s*\)/g;

/**
 * Bare imports in built JavaScript whose package `declared` lacks. Host modules count too:
 * Pi provides them at runtime, but JSR resolves only what the manifest declares.
 * ponytail: regex over emitted JS, enough for tsc output; use an AST if a bundler output is checked.
 */
export function undeclaredImports(source: string, declared: ReadonlySet<string>): string[] {
  const missing: string[] = [];
  for (const match of source.matchAll(STATIC_IMPORT)) {
    const specifier = match[1] ?? match[2] ?? match[3] ?? "";
    if (!specifier || specifier.startsWith(".") || specifier.startsWith("/") || /^(node|bun):/.test(specifier)) continue;
    const name = specifier.startsWith("@") ? specifier.split("/").slice(0, 2).join("/") : specifier.split("/")[0]!;
    if (builtinModules.includes(name) || declared.has(name) || missing.includes(name)) continue;
    missing.push(name);
  }
  return missing;
}

function listBuilt(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    return statSync(path).isDirectory() ? listBuilt(path) : path.endsWith(".js") ? [path] : [];
  });
}

function listSources(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const files: string[] = [];
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) files.push(...listSources(path));
    else if (path.endsWith(".ts") && !path.endsWith(".d.ts")) files.push(path);
  }
  return files;
}

function packageDirs(root: string): { name: string; dir: string; manifest: Manifest }[] {
  const packagesDir = join(root, "packages");
  if (!existsSync(packagesDir)) return [];
  const result: { name: string; dir: string; manifest: Manifest }[] = [];
  for (const entry of readdirSync(packagesDir)) {
    const dir = join(packagesDir, entry);
    const manifestPath = join(dir, "package.json");
    if (!statSync(dir).isDirectory() || !existsSync(manifestPath)) continue;
    result.push({ name: entry, dir, manifest: JSON.parse(readFileSync(manifestPath, "utf8")) as Manifest });
  }
  return result;
}

/** `privateOverride` marks packages private for the check, as if their manifest said so. */
export function checkRepo(root: string, privateOverride: Record<string, boolean> = {}): RepoIssue[] {
  const issues: RepoIssue[] = [];
  const packages = packageDirs(root);
  const isPrivate = new Map(packages.map(({ manifest }) => [String(manifest.name), privateOverride[String(manifest.name)] ?? manifest.private === true]));
  for (const { name, dir, manifest } of packages) {
    if (!isPrivate.get(String(manifest.name))) {
      for (const dep of Object.keys(object(manifest.dependencies))) {
        if (isPrivate.get(dep)) issues.push({ pkg: name, issue: `public package depends on private ${dep}` });
      }
    }
    const pi = manifest.pi && typeof manifest.pi === "object" ? (manifest.pi as Record<string, unknown>) : {};
    const declared = strings(pi.extensions);
    const distDir = join(dir, "dist");
    if (declared.length > 0) {
      for (const entry of declared) {
        if (!existsSync(join(dir, entry))) issues.push({ pkg: name, issue: `missing build output ${entry}; run bun run build` });
      }
    }
    const hasDist = existsSync(distDir) && (declared.length > 0 ? declared.every((entry) => existsSync(join(dir, entry))) : existsSync(join(distDir, "index.js")));
    for (const issue of checkManifest(name, manifest, { hasDist })) issues.push({ pkg: name, issue });
    const deps = new Set(Object.keys({ ...object(manifest.dependencies), ...object(manifest.peerDependencies), ...object(manifest.optionalDependencies) }));
    for (const file of listBuilt(distDir)) {
      for (const dep of undeclaredImports(readFileSync(file, "utf8"), deps)) {
        issues.push({ pkg: name, issue: `${relative(root, file)} imports undeclared ${dep}` });
      }
    }
    for (const file of listSources(join(dir, "src"))) {
      for (const issue of scanImports(readFileSync(file, "utf8"))) {
        issues.push({ pkg: name, issue: `${relative(root, file)}: ${issue}` });
      }
    }
  }
  return issues;
}

export interface PublishPlan {
  ran: string[];
  skipped: string[];
}

/** Which packages a release would publish. Private packages are reported, never published. */
export function publishPlan(root: string): PublishPlan {
  const plan: PublishPlan = { ran: [], skipped: [] };
  for (const { dir, manifest } of packageDirs(root)) {
    const name = typeof manifest.name === "string" ? manifest.name : dir;
    if (manifest.private === true) plan.skipped.push(name);
    else plan.ran.push(dir);
  }
  return plan;
}
