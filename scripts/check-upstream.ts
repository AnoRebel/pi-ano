import { readFileSync } from "node:fs";

export interface LedgerEntry {
  name: string;
  repo: string;
  pinned: string;
  license: string;
  packages?: string[];
  notes?: string;
}

export interface UpstreamResult {
  name: string;
  repo: string;
  pinned: string;
  latest?: string;
  status: "update" | "current" | "offline" | "error";
  detail: string;
}

export function loadLedger(path: string): LedgerEntry[] {
  const parsed = Bun.YAML.parse(readFileSync(path, "utf8")) as unknown;
  const entries = (parsed as { entries?: unknown } | null)?.entries;
  if (!Array.isArray(entries)) throw new Error("ledger has no entries array");

  return entries.map((entry, index) => {
    if (!entry || typeof entry !== "object") throw new Error(`entry ${index} must be an object`);
    const value = entry as Record<string, unknown>;
    for (const key of ["name", "repo", "pinned", "license"] as const) {
      const field = value[key];
      if (typeof field !== "string" || field.trim().length === 0) throw new Error(`entry ${index} is missing ${key}`);
    }
    const packages = Array.isArray(value.packages)
      ? value.packages.filter((item): item is string => typeof item === "string")
      : undefined;
    return {
      name: value.name as string,
      repo: value.repo as string,
      pinned: value.pinned as string,
      license: value.license as string,
      ...(packages ? { packages } : {}),
      ...(typeof value.notes === "string" ? { notes: value.notes } : {}),
    };
  });
}

export function normalizeTag(tag: string): string {
  return tag.trim().replace(/^v/i, "");
}

export function upstreamUrl(repo: string, perPage = 5): string {
  return `https://api.github.com/repos/${repo}/releases?per_page=${perPage}`;
}

export interface CheckOptions {
  offline?: boolean;
  fetcher?: (url: string) => Promise<Response>;
  perPage?: number;
}

/** Read-only: reports the latest release tag, never edits the ledger or the packages. */
export async function checkUpstream(entries: LedgerEntry[], options: CheckOptions = {}): Promise<UpstreamResult[]> {
  const fetcher = options.fetcher ?? ((url: string) => fetch(url, { headers: { "user-agent": "pi-ano-upstream-check" } }));
  const perPage = options.perPage ?? 5;
  const results: UpstreamResult[] = [];

  for (const entry of entries) {
    const base = { name: entry.name, repo: entry.repo, pinned: entry.pinned };
    if (options.offline) {
      results.push({ ...base, status: "offline", detail: "not checked (offline)" });
      continue;
    }
    try {
      const response = await fetcher(upstreamUrl(entry.repo, perPage));
      if (!response.ok) {
        results.push({ ...base, status: "error", detail: `HTTP ${response.status}` });
        continue;
      }
      const releases = (await response.json()) as unknown;
      const latest = Array.isArray(releases)
        ? releases.map((release) => (release && typeof release === "object" ? (release as Record<string, unknown>).tag_name : undefined)).find((tag): tag is string => typeof tag === "string")
        : undefined;
      if (!latest) {
        results.push({ ...base, status: "error", detail: "no published release found" });
      } else if (normalizeTag(latest) === normalizeTag(entry.pinned)) {
        results.push({ ...base, latest, status: "current", detail: "pinned revision is the latest release" });
      } else {
        results.push({ ...base, latest, status: "update", detail: `latest release ${latest}, review against ${entry.pinned}` });
      }
    } catch (cause) {
      results.push({ ...base, status: "error", detail: cause instanceof Error ? cause.message : String(cause) });
    }
  }

  return results;
}

if (import.meta.main) {
  const offline = process.argv.includes("--offline");
  const entries = loadLedger(`${process.cwd()}/upstream/ledger.yaml`);
  const results = await checkUpstream(entries, { offline });
  for (const result of results) {
    console.log(`${result.status.padEnd(7)} ${result.name.padEnd(26)} ${result.latest ?? "-"}  ${result.detail}`);
  }
}
