// Adapted from pi-web-search (MIT, Gagan Devagiri): providers/github.ts.
import type { Provider, SearchHit } from "../types.js";
import { record } from "./util.js";

export const GITHUB_SEARCH_URL = "https://api.github.com/search/code";

const encodePath = (path: string): string => path.split("/").map(encodeURIComponent).join("/");

/**
 * GitHub REST code search. Only repositories GitHub reports as public are kept: a token can see
 * private code, and this tool returns public code only.
 */
export function parseGitHub(payload: unknown): { hits: SearchHit[]; withheld: number } {
  const items = record(payload)?.items;
  const hits: SearchHit[] = [];
  let withheld = 0;
  if (!Array.isArray(items)) return { hits, withheld };
  for (const entry of items) {
    const item = record(entry);
    const repository = record(item?.repository);
    if (!item || !repository) continue;
    if (repository.private !== false && repository.visibility !== "public") {
      withheld += 1;
      continue;
    }
    const repo = typeof repository.full_name === "string" ? repository.full_name : "";
    const path = typeof item.path === "string" ? item.path : "";
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || !path) continue;
    const branch = typeof repository.default_branch === "string" ? repository.default_branch : "HEAD";
    const fragments = Array.isArray(item.text_matches)
      ? item.text_matches.flatMap((match) => (typeof record(match)?.fragment === "string" ? [record(match)!.fragment as string] : []))
      : [];
    hits.push({
      id: `github-${hits.length}`,
      title: `${repo}/${path}`,
      url: `https://github.com/${repo}/blob/${encodePath(branch)}/${encodePath(path)}`,
      repo,
      path,
      source: "github",
      ...(fragments.length ? { snippet: fragments.join("\n\n") } : {}),
      kind: "code",
    });
    if (hits.length >= 10) break;
  }
  return { hits, withheld };
}

export function githubProvider(options: { token?: string; fetcher?: typeof fetch }): Provider | undefined {
  const token = options.token;
  if (!token) return undefined;
  const fetcher = options.fetcher ?? fetch;
  return {
    name: "github",
    scopes: ["code"],
    async search(query, { signal }) {
      const url = new URL(GITHUB_SEARCH_URL);
      url.searchParams.set("q", query.replace(/\blang:/gi, "language:"));
      url.searchParams.set("per_page", "10");
      const response = await fetcher(url.href, {
        headers: {
          authorization: `Bearer ${token}`,
          accept: "application/vnd.github.text-match+json",
          "x-github-api-version": "2022-11-28",
          "user-agent": "pi-ano-search",
        },
        ...(signal ? { signal } : {}),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return parseGitHub(await response.json()).hits;
    },
  };
}
