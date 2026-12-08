import type { SearchHit } from "../src/types";

const FILLER = [
  "The runtime ships a bundler, a test runner and a package manager in one binary.",
  "Configuration lives in a single file at the project root and is read on startup.",
  "Most commands accept a --watch flag that restarts the process when files change.",
  "Release notes list breaking changes first, followed by fixes and smaller additions.",
  "Plugins register hooks that run before and after each build step.",
];

/** A provider excerpt of about `chars` characters with one sentence about the query topic. */
export function excerptText(index: number, chars = 1200): string {
  const sentences: string[] = [];
  let length = 0;
  for (let i = 0; length < chars; i++) {
    const sentence = i === 7 ? `AbortSignal.timeout(${index}000) aborts the fetch after the given number of milliseconds.` : FILLER[(i + index) % FILLER.length]!;
    sentences.push(sentence);
    length += sentence.length + 1;
  }
  return sentences.join(" ");
}

/** Ten keyed-provider web hits with 1,200-character excerpts, like Exa returns. */
export const webFixture = (): SearchHit[] =>
  Array.from({ length: 10 }, (_, index) => ({
    id: `exa-${index}`,
    ref: String(index + 1),
    title: `Document ${index}`,
    url: `https://example.com/docs/${index}`,
    source: "exa",
    snippet: excerptText(index),
    kind: "web" as const,
  }));

/** A long page whose paragraphs are tagged with its name, so a preview shows which page it came from. */
export const pageText = (name: string, chars = 20_000): string => {
  const paragraphs: string[] = [];
  for (let i = 0, length = 0; length < chars; i++) {
    const paragraph = `${name} paragraph ${i}. ${excerptText(i, 300)}`;
    paragraphs.push(paragraph);
    length += paragraph.length + 2;
  }
  return paragraphs.join("\n\n");
};
