// Adapted from pi-web-search (MIT, Gagan Devagiri): constants.ts, search-terms.ts, previews.ts.

/** Characters shown per search hit; the full excerpt stays behind its ref. */
export const PREVIEW_PASSAGE_CHARS = 400;

const STOPWORDS = new Set(
  "a an and are as at be been but by can could did do does for from had has have how i if in into is it its me my of on or our should so that the their them then there these they this to up us was we were what when where which who why will with would you your".split(
    " ",
  ),
);

/** Lowercased words, numbers and identifier fragments, minus common function words. */
export function searchTerms(text: string): string[] {
  return (text.toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? []).filter((term) => !STOPWORDS.has(term));
}

/** Splits text into passages of at most `limit` chars, preferring paragraph, then sentence, then word breaks. */
export function passages(text: string, limit: number): string[] {
  const chunks: string[] = [];
  let start = 0;
  while (text.length - start > limit) {
    const window = text.slice(start, start + limit);
    const paragraph = [...window.matchAll(/\n[ \t\r]*\n/gu)].at(-1)?.index;
    const sentence = [...window.matchAll(/[.!?。！？](?=\s)/gu)].at(-1)?.index;
    const space = [...window.matchAll(/\s/gu)].at(-1)?.index;
    let length =
      paragraph !== undefined && paragraph >= limit / 3
        ? paragraph
        : sentence !== undefined && sentence >= limit / 3
          ? sentence + 1
          : space !== undefined && space >= limit / 3
            ? space
            : limit;
    if (/[\uD800-\uDBFF]/u.test(window[length - 1] ?? "")) length--;
    chunks.push(text.slice(start, start + length).trim());
    start += length;
    while (/\s/u.test(text[start] ?? "")) start++;
  }
  chunks.push(text.slice(start).trim());
  return chunks.filter(Boolean);
}

const K1 = 1.2;
const B = 0.75;

/**
 * The passage of `text` that best matches `query` (BM25 over the result's own passages), quoted
 * verbatim. Undefined when the text already fits or the query has no usable terms.
 */
export function queryPreview(text: string, query: string, limit: number): string | undefined {
  if (text.length <= limit) return undefined;
  const terms = new Set(searchTerms(query));
  if (!terms.size) return undefined;
  const chunks = passages(text, limit);
  const vectors = chunks.map((passage) => {
    const words = searchTerms(passage);
    const matches = new Map<string, number>();
    for (const term of words) if (terms.has(term)) matches.set(term, (matches.get(term) ?? 0) + 1);
    return { length: words.length, matches };
  });
  const average = vectors.reduce((sum, entry) => sum + entry.length, 0) / vectors.length || 1;
  const documents = new Map<string, number>();
  for (const { matches } of vectors) for (const term of matches.keys()) documents.set(term, (documents.get(term) ?? 0) + 1);
  let best: string | undefined;
  let bestScore = 0;
  vectors.forEach(({ length, matches }, index) => {
    let score = 0;
    const normalization = K1 * (1 - B + (B * length) / average);
    for (const [term, frequency] of matches) {
      const count = documents.get(term) ?? 0;
      score += (Math.log1p((vectors.length - count + 0.5) / (count + 0.5)) * frequency * (K1 + 1)) / (frequency + normalization);
    }
    if (score > bestScore) {
      best = chunks[index];
      bestScore = score;
    }
  });
  return best;
}

/** A bounded excerpt: the best query passage, else the leading passage. */
export function excerpt(text: string, query: string, limit: number): string {
  if (text.length <= limit) return text;
  const chosen = queryPreview(text, query, limit) ?? passages(text, limit)[0] ?? text.slice(0, limit);
  return `${chosen}…`;
}
