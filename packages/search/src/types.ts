export interface SearchHit {
  id: string;
  ref?: string;
  title: string;
  url: string;
  source: string;
  snippet?: string;
  repo?: string;
  path?: string;
  line?: number;
  kind: "web" | "code" | "doc";
  flagged?: string;
  /** For a page read: the exact `ref` that continues past this preview. */
  more?: string;
}

export interface SearchFailure {
  provider: string;
  reason: string;
}

export interface ReadResult {
  content: string;
  truncated: boolean;
  source: string;
}

export interface SearchResponse {
  hits: SearchHit[];
  /** The queries joined; formatting picks query-aware excerpts with it. */
  query?: string;
  content?: string;
  truncated?: boolean;
  /** For a ref read: the exact `ref` that continues past this part. */
  more?: string;
  failures?: SearchFailure[];
  error?: string;
  fromCache?: boolean;
  /** One-line limits of this answer (capped, filtered, cut, undated); absent when none apply. */
  notes?: string[];
}

export interface ProviderSearchOptions {
  recency?: string;
  domains?: string[];
  signal?: AbortSignal;
}

export interface Provider {
  name: string;
  scopes: readonly ("web" | "code")[];
  search(query: string, options: ProviderSearchOptions): Promise<SearchHit[]>;
  /** Tried first for queries it is made for, such as Context7 for `library:/owner/name`. */
  prefers?(query: string): boolean;
  /** True when the provider applies `recency` itself; others return undated results. */
  recency?: boolean;
}

export interface Reader {
  read(url: string, signal?: AbortSignal): Promise<ReadResult>;
}

/** True when the hits do not address the query; the search then tries the next provider. */
export type OffTopicCheck = (query: string, hits: SearchHit[], signal?: AbortSignal) => Promise<boolean>;

export type Ranker = (hits: SearchHit[], query: string) => Promise<SearchHit[]>;

export type SearchScope = "web" | "code" | "both";
export type SearchEffort = "fast" | "thorough";
