import { truncateWithMarker } from "@anorebel/pi-ano-shared";

const TOKEN = /\[image-\d+\]/g;

export function findImageTokens(text: string): string[] {
  return [...text.matchAll(TOKEN)].map((match) => match[0]);
}

/**
 * Native graphics are used when the terminal supports them; otherwise the token
 * stays readable and the open action still works.
 */
export function renderImageToken(token: string, width: number, options: { graphics: boolean }): string {
  const label = options.graphics ? `▣ ${token} · preview` : `${token} · text preview`;
  return truncateWithMarker(label, Math.max(0, width));
}

export function imageActions(token: string): string[] {
  return ["open", "copy"].filter(() => Boolean(token));
}

export function previewLabel(path: string, size?: { width: number; height: number }): string {
  const name = path.split(/[\\/]/).pop() ?? path;
  return size ? `${name} · ${size.width}×${size.height}` : name;
}
