import type { ExtensionUIContext } from "@earendil-works/pi-coding-agent";
import { dialogPlacement } from "@anorebel/pi-ano-shared";
import { mountDialog } from "@anorebel/pi-ano-ui";
import { createQuestionForm } from "./form.js";
import type { FormResult } from "./types.js";
import type { Presenter } from "./tool.js";

/**
 * Presents a questionnaire through the shared dialog host, inline by default.
 * Aborting `options.signal` closes the form and reports it as cancelled.
 */
export function createPresenter(ui: ExtensionUIContext): Presenter {
  return async (questions, options) => {
    const result = await mountDialog<FormResult>(
      ui,
      (tui, theme, keys, done) =>
        createQuestionForm({
          questions,
          title: options.title,
          theme: theme as unknown as { fg(color: string, text: string): string; bold(text: string): string },
          tui,
          done,
          invalidate: () => tui.requestRender(),
          deadline: options.timeoutSeconds ? Date.now() + options.timeoutSeconds * 1000 : undefined,
          draft: options.draft,
          onChange: options.onChange,
          allowDefer: options.allowDefer,
          escapeDefers: options.escapeDefers,
          onInteract: options.onInteract,
          notice: options.notice,
          keys: keys as unknown as { matches(data: string, id: string): boolean },
        }),
      {
        placement: dialogPlacement("ask"),
        minHeight: Math.min(20, questions.length * 4 + 6),
        blocked: { kind: "question", message: "Waiting for your answer" },
        signal: options.signal,
      },
    );
    return result ?? { status: "cancelled", answers: {}, unanswered: questions.map((question) => question.id), skipped: [] };
  };
}
