import { visibleWidth } from "@earendil-works/pi-tui";

/**
 * Compact footer: Pi's own footer, with its folder line moved onto the stats line when that fits.
 * Pi's footer is rendered as is (its stats, cost and model logic stay Pi's), once at full width and
 * once at the width left beside the folder; the narrow stats line is used only when it lost nothing.
 */
type Footer = { render(width: number): string[]; footerData?: unknown; getSessionStats?: unknown; [PATCHED]?: boolean };
const PATCHED = Symbol.for("pi-ano.compactFooter");
const GAP = 3;

const plain = (line: string): string => line.replace(/\x1b\[[0-9;]*m/g, "").replace(/\s+/g, " ").trim();

export function compactLines(render: (width: number) => string[], width: number): string[] {
  const full = render(width);
  if (full.length < 2) return full;
  const folder = full[0]!;
  const rest = width - visibleWidth(folder) - GAP;
  if (rest < 20) return full;
  const narrow = render(rest);
  if (narrow.length < 2 || plain(narrow[0]!) !== plain(folder) || plain(narrow[1]!) !== plain(full[1]!)) return full;
  return [folder + " ".repeat(GAP) + narrow[1], ...full.slice(2)];
}

/** Pi's FooterComponent (Pi-Bolt renames the class, not its members). */
export function findFooter(root: unknown, limit = 4000): Footer | undefined {
  const queue: unknown[] = [root];
  for (let i = 0; i < queue.length && i < limit; i++) {
    const node = queue[i] as (Footer & { children?: unknown; component?: unknown; target?: unknown }) | null;
    if (!node || typeof node !== "object") continue;
    if (typeof node.render === "function" && node.footerData && typeof node.getSessionStats === "function") return node;
    if (Array.isArray(node.children)) queue.push(...node.children);
    if (node.component) queue.push(node.component);
    if (node.target) queue.push(node.target);
  }
  return undefined;
}

/** Patches the footer found under `root`; returns the undo, or undefined when there is none. */
export function compactFooter(root: unknown): (() => void) | undefined {
  const footer = findFooter(root);
  if (!footer || footer[PATCHED]) return undefined;
  const own = Object.prototype.hasOwnProperty.call(footer, "render");
  const original = footer.render;
  footer.render = (width: number) => compactLines((w) => original.call(footer, w), width);
  footer[PATCHED] = true;
  return () => {
    if (own) footer.render = original;
    else delete (footer as Partial<Footer>).render;
    delete footer[PATCHED];
  };
}
