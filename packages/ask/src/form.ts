import { Input, type Component, type TUI } from "@earendil-works/pi-tui";
import { createForm } from "./core.js";
import type { FormResult, AskQuestion } from "./types.js";
import { truncateWithMarker, wrapCell } from "@anorebel/pi-ano-shared";

export interface QuestionFormOptions {
  questions: readonly AskQuestion[];
  title?: string;
  theme: { fg(color: string, text: string): string; bold(text: string): string };
  tui: TUI;
  done: (result: FormResult) => void;
  invalidate: () => void;
  deadline?: number;
}

type Row = { kind: "option"; index: number } | { kind: "custom" } | { kind: "next" };
type Mode = "options" | "custom" | "note" | "cancel";

const HINTS = "↑↓ move · Enter select · Space toggle · Tab question · n note · s skip · c cancel · Esc cancel";

export function createQuestionForm(options: QuestionFormOptions): Component & { dispose?(): void } {
  const { questions, theme, tui, done, invalidate } = options;
  const form = createForm(questions);
  const input = new Input({ placeholder: "type here" });
  input.focused = true;

  let index = 0;
  let cursor = 0;
  let top = 0;
  let mode: Mode = "options";

  const question = (): AskQuestion => questions[index] as AskQuestion;

  const rows = (): Row[] => {
    const current = question();
    if (current.type === "text") return [{ kind: "custom" }, { kind: "next" }];
    return [
      ...(current.options ?? []).map((_, optionIndex) => ({ kind: "option" as const, index: optionIndex })),
      { kind: "custom" },
      { kind: "next" },
    ];
  };

  const selected = (label: string): boolean => (form.draft(question().id)?.values ?? []).includes(label);

  const invalidateAll = (): void => {
    invalidate();
    tui.requestRender();
  };

  const submit = (): void => {
    done(form.submit());
  };

  const advance = (): void => {
    if (index < questions.length - 1) {
      index += 1;
      cursor = 0;
      top = 0;
      mode = "options";
    } else {
      submit();
    }
  };

  const openInput = (next: Mode, initial = ""): void => {
    mode = next;
    input.setValue(initial);
    invalidateAll();
  };

  return {
    render(width: number): string[] {
      const safeWidth = Math.max(1, width);
      const maxLines = Math.max(6, Math.min((tui.terminal?.rows ?? 24) - 2, 20));
      const progress = `${index + 1}/${questions.length}`;
      const remaining = options.deadline ? ` · ${Math.max(0, Math.ceil((options.deadline - Date.now()) / 1000))}s` : "";
      const header = [truncateWithMarker(`${options.title ?? "Questions"} · ${progress}${remaining}`, safeWidth), ""];

      const current = question();
      const promptLines = wrapCell(current.prompt, Math.max(1, safeWidth)).map((line) => truncateWithMarker(line, safeWidth));
      const entries = rows();
      const entryLines: string[] = [];
      const bodyForMode = mode !== "options";
      if (bodyForMode) {
        entryLines.push(`  ${truncateWithMarker(mode === "note" ? "Note" : mode === "cancel" ? "Reason" : "Answer", safeWidth - 2)}`);
        for (const line of input.render(Math.max(1, safeWidth - 2))) entryLines.push(`  ${line}`);
      } else {
        const draft = form.draft(current.id);
        entries.forEach((row, rowIndex) => {
          const pointer = rowIndex === cursor ? "▸ " : "  ";
          if (row.kind === "option") {
            const option = current.options?.[row.index];
            if (!option) return;
            const marker = current.type === "multi" ? `[${selected(option.label) ? "x" : " "}]` : selected(option.label) ? "(•)" : "( )";
            entryLines.push(`${pointer}${marker} ${option.label}`);
            if (option.description) entryLines.push(`    ${theme.fg("muted", option.description)}`);
          } else if (row.kind === "custom") {
            const typed = draft?.customText ? `: ${draft.customText}` : "";
            entryLines.push(`${pointer}✎ ${current.type === "text" ? "Answer" : "Type something."}${typed}`);
          } else {
            const label = rowIndex === entries.length - 1 && index === questions.length - 1 ? "Submit" : "Next";
            entryLines.push(`${pointer}→ ${label}`);
          }
        });
      }

      const footer = bodyForMode
        ? [theme.fg("muted", "Enter save · Esc back")]
        : [theme.fg("muted", HINTS)];
      const chrome = header.length + promptLines.length + footer.length + 1;
      const viewport = Math.max(1, maxLines - chrome);
      if (cursor < top) top = cursor;
      if (cursor >= top + viewport) top = cursor - viewport + 1;
      top = Math.max(0, Math.min(top, Math.max(0, entries.length - viewport)));
      const visibleEntries = entryLines.slice(bodyForMode ? 0 : top, bodyForMode ? entryLines.length : top + viewport);

      const lines = [...header, ...promptLines, ...visibleEntries, "", ...footer];
      return lines.slice(0, maxLines).map((line) => truncateWithMarker(line, safeWidth));
    },

    invalidate(): void {},

    handleInput(data: string): void {
      if (mode !== "options") {
        if (data === "\x1b") {
          mode = "options";
          invalidateAll();
          return;
        }
        if (data === "\r" || data === "\n") {
          const value = input.getValue().trim();
          if (mode === "note") form.setNote(question().id, value);
          else if (mode === "custom") {
            form.setCustom(question().id, value);
            cursor = rows().length - 1;
          }
          else if (mode === "cancel") {
            done(form.cancel(value || undefined));
            return;
          }
          mode = "options";
          invalidateAll();
          return;
        }
        input.handleInput(data);
        invalidateAll();
        return;
      }

      if (data === "\x1b") {
        done(form.cancel());
        return;
      }
      if (data === "\x1b[A") {
        cursor = Math.max(0, cursor - 1);
        invalidateAll();
        return;
      }
      if (data === "\x1b[B") {
        cursor = Math.min(rows().length - 1, cursor + 1);
        invalidateAll();
        return;
      }
      if (data === "\t" || data === "\x1b[C") {
        index = (index + 1) % questions.length;
        cursor = 0;
        top = 0;
        invalidateAll();
        return;
      }
      if (data === "\x1b[Z" || data === "\x1b[D") {
        index = (index - 1 + questions.length) % questions.length;
        cursor = 0;
        top = 0;
        invalidateAll();
        return;
      }
      if (data === "n") {
        openInput("note", form.draft(question().id)?.note ?? "");
        return;
      }
      if (data === "s") {
        form.skip(question().id);
        advance();
        invalidateAll();
        return;
      }
      if (data === "c") {
        openInput("cancel");
        return;
      }

      const row = rows()[cursor];
      if (!row) return;

      if (data === " ") {
        if (row.kind === "option" && question().type === "multi") {
          const option = question().options?.[row.index];
          if (option) {
            const current = form.draft(question().id)?.values ?? [];
            const next = selected(option.label) ? current.filter((value) => value !== option.label) : [...current, option.label];
            form.choose(question().id, next);
            invalidateAll();
          }
        }
        return;
      }

      if (data !== "\r" && data !== "\n") return;

      if (row.kind === "custom") {
        openInput("custom", form.draft(question().id)?.customText ?? "");
        return;
      }
      if (row.kind === "next") {
        advance();
        invalidateAll();
        return;
      }

      const option = question().options?.[row.index];
      if (!option) return;
      if (question().type === "multi") {
        const current = form.draft(question().id)?.values ?? [];
        const next = selected(option.label) ? current.filter((value) => value !== option.label) : [...current, option.label];
        form.choose(question().id, next);
        invalidateAll();
        return;
      }

      form.choose(question().id, [option.label]);
      advance();
      invalidateAll();
    },
  };
}
