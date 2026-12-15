import type { ExtensionUIContext } from "@earendil-works/pi-coding-agent";
import type { Presenter } from "./tool.js";
import type { FormAnswer, FormResult } from "./types.js";

const DONE = "✓ Done";

/**
 * Questions as Pi's plain dialogs, for hosts without the terminal UI (RPC mode, e.g. an editor over
 * pi-acp): one select per choice question, repeated selects for multi-choice, an input for text.
 * A host that cancels a dialog (pi-acp cancels `input`) leaves that question unanswered.
 */
export function createDialogPresenter(ui: Pick<ExtensionUIContext, "select" | "input">): Presenter {
  return async (questions, { signal }) => {
    const answers: Record<string, FormAnswer> = {};
    const unanswered: string[] = [];
    const cancelled = (): FormResult => ({ status: "cancelled", answers, unanswered: questions.filter((q) => !answers[q.id]).map((q) => q.id), skipped: [] });
    for (const question of questions) {
      if (signal.aborted) return cancelled();
      const title = question.header ? `${question.header}: ${question.prompt}` : question.prompt;
      const labels = (question.options ?? []).map((option) => option.label);
      if (question.type === "text" || labels.length === 0) {
        const text = (await ui.input(title, undefined, { signal }))?.trim();
        if (text) answers[question.id] = { values: [text], labels: [text], customText: text };
        else unanswered.push(question.id);
        continue;
      }
      if (question.type === "single") {
        const picked = await ui.select(title, labels, { signal });
        if (picked === undefined) return cancelled();
        answers[question.id] = { values: [picked], labels: [picked] };
        continue;
      }
      const chosen: string[] = [];
      for (;;) {
        const rest = labels.filter((label) => !chosen.includes(label));
        if (rest.length === 0) break;
        const picked = await ui.select(`${title}${chosen.length ? ` (chosen: ${chosen.join(", ")})` : " (pick one at a time)"}`, [...rest, DONE], { signal });
        if (picked === undefined) return cancelled();
        if (picked === DONE) break;
        chosen.push(picked);
      }
      if (chosen.length) answers[question.id] = { values: chosen, labels: chosen };
      else unanswered.push(question.id);
    }
    return { status: "submitted", answers, unanswered, skipped: [] };
  };
}

/** The terminal form in the TUI, plain dialogs in any other mode with a UI (RPC), none without one. */
export function presenterForContext(ctx: { hasUI: boolean; mode: string; ui: ExtensionUIContext }, tuiPresenter: (ui: ExtensionUIContext) => Presenter): Presenter | undefined {
  if (!ctx.hasUI) return undefined;
  return ctx.mode === "tui" ? tuiPresenter(ctx.ui) : createDialogPresenter(ctx.ui);
}
