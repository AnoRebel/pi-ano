import { Input, matchesKey, type Component, type TUI } from "@earendil-works/pi-tui";
import { createForm } from "./core.js";
import { PASTE_KEY, readClipboardPaste } from "./paste.js";
import type { AskQuestion, FormDraft, FormResult } from "./types.js";
import { truncateWithMarker, wrapCell } from "@anorebel/pi-ano-shared";

export interface QuestionFormOptions {
  questions: readonly AskQuestion[];
  title?: string;
  theme: { fg(color: string, text: string): string; bold(text: string): string };
  tui: TUI;
  done: (result: FormResult) => void;
  invalidate: () => void;
  deadline?: number;
  /** Restores an earlier draft (a deferred or recovered form). */
  draft?: FormDraft;
  /** Called after every change to the answers, for the session journal. */
  onChange?: (draft: FormDraft) => void;
  /** Ctrl+L ("answer later") ends the form as `deferred`. */
  allowDefer?: boolean;
  /** Esc defers instead of cancelling (a queued form steps aside; `c` still cancels). */
  escapeDefers?: boolean;
  /** The first key pressed in the form; it stops the countdown for good. */
  onInteract?: () => void;
  /** One muted line under the title. */
  notice?: string;
  /** Pi's keybindings, for the paste key. */
  keys?: { matches(data: string, id: string): boolean };
  /** Clipboard reader; tests inject one. */
  paste?: () => Promise<string | undefined>;
}

type Row = { kind: "option"; index: number } | { kind: "custom" } | { kind: "next" };
type Mode = "options" | "custom" | "note" | "cancel";

const enter = (data: string): boolean => matchesKey(data, "enter") || data === "\n";
const PASTE_START = "\x1b[200~";
const PASTE_END = "\x1b[201~";

export function createQuestionForm(options: QuestionFormOptions): Component & { dispose?(): void } {
  const { theme, tui, done, invalidate } = options;
  const form = createForm(options.questions, options.draft);
  const input = new Input({ placeholder: "type here" });
  input.focused = true;

  let index = 0;
  let cursor = 0;
  let top = 0;
  let mode: Mode = "options";
  let deadline = options.deadline;
  let notice = options.notice;
  let finished = false;

  const questions = (): readonly AskQuestion[] => form.questions;
  const question = (): AskQuestion => questions()[index] as AskQuestion;
  const hints = [
    "↑↓ move · Enter select · Space toggle · Tab question · n note · t type · s skip · c cancel",
    options.allowDefer ? "Ctrl+L later" : "",
    options.escapeDefers ? "Esc hide" : "Esc cancel",
  ].filter(Boolean).join(" · ");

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

  const changed = (): void => {
    options.onChange?.(form.snapshot());
  };

  const finish = (result: FormResult): void => {
    finished = true;
    done(result);
  };

  const advance = (): void => {
    if (index < questions().length - 1) {
      index += 1;
      cursor = 0;
      top = 0;
      mode = "options";
    } else {
      finish(form.submit());
    }
  };

  const openInput = (next: Mode, initial = ""): void => {
    mode = next;
    input.setValue(initial);
    invalidateAll();
  };

  const paste = (): void => {
    const read = options.paste ?? (() => readClipboardPaste());
    read()
      .then((text) => {
        if (!text || finished) return;
        if (mode === "options") openInput("custom", form.draft(question().id)?.customText ?? "");
        input.handleInput(`${PASTE_START}${text}${PASTE_END}`);
        invalidateAll();
      })
      .catch((error: unknown) => {
        notice = `Paste failed: ${error instanceof Error ? error.message : String(error)}`;
        invalidateAll();
      });
  };

  return {
    render(width: number): string[] {
      const safeWidth = Math.max(1, width);
      const maxLines = Math.max(6, Math.min((tui.terminal?.rows ?? 24) - 2, 20));
      const progress = `${index + 1}/${questions().length}`;
      const remaining = deadline ? ` · ${Math.max(0, Math.ceil((deadline - Date.now()) / 1000))}s` : "";
      const header = [
        truncateWithMarker(`${options.title ?? "Questions"} · ${progress}${remaining}`, safeWidth),
        notice ? theme.fg("muted", notice) : "",
      ];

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
            const fallback = deadline && [current.fallback].flat().includes(option.label) ? theme.fg("muted", " (fallback)") : "";
            entryLines.push(`${pointer}${marker} ${option.label}${fallback}`);
            if (option.description) entryLines.push(`    ${theme.fg("muted", option.description)}`);
          } else if (row.kind === "custom") {
            const typed = draft?.customText ? `: ${draft.customText}` : "";
            entryLines.push(`${pointer}✎ ${current.type === "text" ? "Answer" : "Type something."}${typed}`);
          } else {
            const label = rowIndex === entries.length - 1 && index === questions().length - 1 ? "Submit" : "Next";
            entryLines.push(`${pointer}→ ${label}`);
          }
        });
      }

      const footer = bodyForMode
        ? [theme.fg("muted", "Enter save · Esc back")]
        : [theme.fg("muted", hints)];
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
      if (deadline !== undefined) {
        // Any key stops the countdown for good: the user is here.
        deadline = undefined;
        options.onInteract?.();
      }
      if (options.keys?.matches(data, PASTE_KEY)) {
        paste();
        return;
      }
      if (matchesKey(data, "ctrl+l") && options.allowDefer) {
        finish(form.defer());
        return;
      }

      // matchesKey, not raw bytes: with the Kitty keyboard protocol Esc, Ctrl+C and the arrows arrive as CSI-u
      if (matchesKey(data, "ctrl+c")) {
        finish(form.cancel());
        return;
      }

      if (mode !== "options") {
        if (matchesKey(data, "escape")) {
          mode = "options";
          invalidateAll();
          return;
        }
        if (enter(data)) {
          const value = input.getValue().trim();
          if (mode === "note") form.setNote(question().id, value);
          else if (mode === "custom") {
            form.setCustom(question().id, value);
            cursor = rows().length - 1;
          }
          else if (mode === "cancel") {
            finish(form.cancel(value || undefined));
            return;
          }
          mode = "options";
          changed();
          invalidateAll();
          return;
        }
        input.handleInput(data);
        invalidateAll();
        return;
      }

      if (matchesKey(data, "escape")) {
        finish(options.escapeDefers && options.allowDefer ? form.defer() : form.cancel());
        return;
      }
      if (matchesKey(data, "up")) {
        cursor = Math.max(0, cursor - 1);
        invalidateAll();
        return;
      }
      if (matchesKey(data, "down")) {
        cursor = Math.min(rows().length - 1, cursor + 1);
        invalidateAll();
        return;
      }
      if (matchesKey(data, "tab") || matchesKey(data, "right")) {
        index = (index + 1) % questions().length;
        cursor = 0;
        top = 0;
        invalidateAll();
        return;
      }
      if (matchesKey(data, "shift+tab") || matchesKey(data, "left")) {
        index = (index - 1 + questions().length) % questions().length;
        cursor = 0;
        top = 0;
        invalidateAll();
        return;
      }
      if (data === "n") {
        openInput("note", form.draft(question().id)?.note ?? "");
        return;
      }
      if (data === "t") {
        const type = form.toggleType(question().id);
        if (type !== "text") notice = `Now ${type === "multi" ? "multi-select" : "single-select"}`;
        changed();
        invalidateAll();
        return;
      }
      if (data === "s") {
        form.skip(question().id);
        changed();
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

      if (matchesKey(data, "space")) {
        if (row.kind === "option" && question().type === "multi") {
          const option = question().options?.[row.index];
          if (option) {
            const current = form.draft(question().id)?.values ?? [];
            const next = selected(option.label) ? current.filter((value) => value !== option.label) : [...current, option.label];
            form.choose(question().id, next);
            changed();
            invalidateAll();
          }
        }
        return;
      }

      if (!enter(data)) return;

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
        changed();
        invalidateAll();
        return;
      }

      form.choose(question().id, [option.label]);
      changed();
      advance();
      invalidateAll();
    },
  };
}
