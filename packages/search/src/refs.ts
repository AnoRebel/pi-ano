import type { SearchHit } from "./types.js";

export interface Refs {
  next(hit: SearchHit): string;
  get(ref: string): SearchHit | undefined;
  putContent(ref: string, content: string): void;
  content(ref: string): string | undefined;
}

/** Stable per-session references so a result can be re-read without the network. */
export function createRefs(maxEntries = 500): Refs {
  let counter = 0;
  const hits = new Map<string, SearchHit>();
  const contents = new Map<string, string>();

  return {
    next(hit) {
      counter += 1;
      const ref = String(counter);
      hits.set(ref, { ...hit, ref });
      while (hits.size > maxEntries) {
        const oldest = hits.keys().next().value;
        if (oldest === undefined) break;
        hits.delete(oldest);
        contents.delete(oldest);
      }
      return ref;
    },
    get(ref) {
      return hits.get(ref);
    },
    putContent(ref, content) {
      if (hits.has(ref)) contents.set(ref, content);
    },
    content(ref) {
      return contents.get(ref);
    },
  };
}
