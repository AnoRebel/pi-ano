import { type Component, matchesKey, stripTerminalSequences, truncateToWidth, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import { ageLabel } from "./inject.js";
import type { Candidate } from "./store.js";

export type ReviewVerb = "promote" | "confirm" | "refuse" | "keep" | "show";
export interface ReviewAction { id: string; verb: ReviewVerb }

interface Theme { fg(color: string, text: string): string; bold(text: string): string }

const clean = (text: string): string => stripTerminalSequences(text).replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, "").replace(/\s+/g, " ").trim();

/** The candidate list: ↑↓ select, p promote, c promote confirmed (preferences), r refuse, k keep, Esc close. */
export function createReviewList(options: {
  candidates: readonly Candidate[];
  theme: Theme;
  now: number;
  notice?: string;
  selected?: string;
  height(): number;
  requestRender(): void;
  done(action: ReviewAction | undefined): void;
}): Component {
  const { theme, candidates, done } = options;
  let index = Math.max(0, candidates.findIndex((c) => c.id === options.selected));
  return {
    render(width: number): string[] {
      const height = Math.max(0, options.height());
      if (width < 20 || height < 8) return [truncateToWidth("Memory review · enlarge terminal · Esc closes", Math.max(0, width), "", true)];
      const inner = width - 4;
      const border = theme.fg("dim", "─".repeat(width));
      const position = `${candidates.length ? index + 1 : 0}/${candidates.length} provisional`;
      const title = theme.bold("Memory review") + " ".repeat(Math.max(1, inner - 13 - visibleWidth(position))) + theme.fg("dim", position);
      const footer = wrapTextWithAnsi(theme.fg("dim", "↑↓ select · p promote · c promote (you confirm it) · r refuse · k keep · Esc close"), inner).slice(0, 2);
      const notice = options.notice ? [theme.fg("accent", truncateToWidth(clean(options.notice), inner, "…"))] : [];
      const available = Math.max(3, height - 6 - footer.length - notice.length);
      const listHeight = Math.max(1, Math.min(candidates.length || 1, Math.floor(available / 2)));
      const start = Math.max(0, Math.min(index - Math.floor(listHeight / 2), candidates.length - listHeight));
      const list = candidates.slice(start, start + listHeight).map((c, offset) => {
        const on = start + offset === index;
        return theme.fg(on ? "accent" : "text", truncateToWidth(`${on ? "> " : "  "}${c.id} ${c.kind.padEnd(10)} ${clean(c.text)}`, inner, "…"));
      });
      if (!candidates.length) list.push(theme.fg("dim", "No provisional candidates. /sleep now consolidates captures."));
      const current = candidates[index];
      const detail: string[] = [];
      if (current) {
        const age = ageLabel(current.ts, options.now);
        const meta = [`source=${current.source}`, `trust=${current.trust}`, current.tags.length ? `tags=${current.tags.join("|")}` : "",
          age ? `recorded ${age}` : "", current.event_at ? `event ${current.event_at}` : "", current.injected ? `served ${current.injected}×` : "",
          current.rediscovered ? `rediscovered ${current.rediscovered}×` : "", current.kept_until ? `kept until ${current.kept_until}` : "",
          current.project ? `project ${current.project}` : "global"].filter(Boolean).join(" · ");
        detail.push(theme.fg("dim", "─".repeat(inner)), ...wrapTextWithAnsi(theme.fg("muted", clean(meta)), inner));
        if (current.kind === "preference" && current.source !== "user") detail.push(theme.fg("warning", "A preference read by the agent: promote with c only if you said it."));
        detail.push(...wrapTextWithAnsi(clean(current.text), inner));
      }
      const body = [...notice, ...list, ...detail.slice(0, Math.max(0, available - list.length))];
      return [border, `  ${title}`, "", ...body.map((line) => `  ${line}`), "", ...footer.map((line) => `  ${line}`), border]
        .slice(0, height).map((line) => truncateToWidth(line, width, "…", true));
    },
    invalidate() {},
    handleInput(data: string) {
      const current = candidates[index];
      if (matchesKey(data, "escape") || matchesKey(data, "ctrl+c") || data === "q") { done(undefined); return; }
      if (matchesKey(data, "up")) index = Math.max(0, index - 1);
      else if (matchesKey(data, "down")) index = Math.min(Math.max(0, candidates.length - 1), index + 1);
      else if (current && (data === "p" || data === "c" || data === "r" || data === "k" || matchesKey(data, "enter"))) {
        const verb: ReviewVerb = data === "p" ? "promote" : data === "c" ? "confirm" : data === "r" ? "refuse" : data === "k" ? "keep" : "show";
        done({ id: current.id, verb });
        return;
      }
      options.requestRender();
    },
  };
}
