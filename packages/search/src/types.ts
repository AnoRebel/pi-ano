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
  content?: string;
  truncated?: boolean;
  failures?: SearchFailure[];
  error?: string;
  fromCache?: boolean;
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
}

export interface Reader {
  read(url: string, signal?: AbortSignal): Promise<ReadResult>;
}

export type Ranker = (hits: SearchHit[], query: string) => Promise<SearchHit[]>;

export type SearchScope = "web" | "code" | "both";
export type SearchEffort = "fast" | "thorough";
