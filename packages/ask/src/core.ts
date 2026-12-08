import type { AskQuestion, FormAnswer, FormResult } from "./types.js";

interface Draft {
  values: string[];
  customText?: string;
  note?: string;
  skipped?: boolean;
}

export interface FormState {
  readonly questions: readonly AskQuestion[];
  choose(id: string, labels: readonly string[], customText?: string): void;
  setCustom(id: string, text: string): void;
  setNote(id: string, note: string): void;
  skip(id: string): void;
  submit(): FormResult;
  cancel(comment?: string): FormResult;
  draft(id: string): Readonly<Draft> | undefined;
}

/** UI-free form state for one questionnaire. Answers are keyed by question id. */
export function createForm(questions: readonly AskQuestion[]): FormState {
  if (questions.length === 0) throw new Error("a questionnaire needs at least one question");
  const ids = new Set<string>();
  for (const question of questions) {
    if (ids.has(question.id)) throw new Error(`duplicate question id: ${question.id}`);
    ids.add(question.id);
    if (question.type !== "text" && (!question.options || question.options.length === 0)) {
      throw new Error(`question ${question.id} needs at least one option`);
    }
  }

  const drafts = new Map<string, Draft>();
  let submitted: FormResult | undefined;

  const question = (id: string): AskQuestion => {
    const found = questions.find((entry) => entry.id === id);
    if (!found) throw new Error(`unknown question: ${id}`);
    return found;
  };

  const update = (id: string, patch: Partial<Draft>): void => {
    question(id);
    if (submitted) throw new Error("questionnaire already submitted");
    drafts.set(id, { ...(drafts.get(id) ?? { values: [] }), ...patch });
  };

  const snapshot = (): FormResult => {
    const answers: Record<string, FormAnswer> = {};
    const unanswered: string[] = [];
    const skipped: string[] = [];

    for (const entry of questions) {
      const draft = drafts.get(entry.id);
      const values = draft?.values ?? [];
      const custom = draft?.customText?.trim();
      if (values.length === 0 && !custom) {
        unanswered.push(entry.id);
        if (draft?.skipped) skipped.push(entry.id);
        continue;
      }
      const answer: FormAnswer = {
        values: values.length > 0 ? [...values] : custom ? [custom] : [],
        labels: values.length > 0 ? [...values] : custom ? [custom] : [],
      };
      if (custom) answer.customText = custom;
      if (draft?.note?.trim()) answer.note = draft.note.trim();
      answers[entry.id] = answer;
    }

    return { status: "submitted", answers, unanswered, skipped };
  };

  return {
    questions,
    choose(id, labels, customText) {
      const entry = question(id);
      if (entry.type === "text") throw new Error(`question ${id} is free text; use setCustom`);
      const allowed = new Set((entry.options ?? []).map((option) => option.label));
      for (const label of labels) {
        if (!allowed.has(label)) throw new Error(`option ${label} is not on question ${id}`);
      }
      const draft: Draft = { values: [...labels] };
      if (customText?.trim()) draft.customText = customText.trim();
      update(id, draft);
    },
    setCustom(id, text) {
      update(id, { values: [], customText: text.trim() });
    },
    setNote(id, note) {
      const existing = drafts.get(id) ?? { values: [] };
      update(id, { ...existing, note });
    },
    skip(id) {
      update(id, { values: [], skipped: true });
    },
    submit() {
      if (submitted) throw new Error("questionnaire already submitted");
      submitted = snapshot();
      return submitted;
    },
    cancel(comment) {
      if (submitted) throw new Error("questionnaire already submitted");
      // A cancelled result carries no answers, so every question is unanswered in it.
      const unanswered = questions.map((entry) => entry.id);
      const skipped = questions.filter((entry) => drafts.get(entry.id)?.skipped).map((entry) => entry.id);
      submitted = { status: "cancelled", answers: {}, unanswered, skipped, ...(comment ? { comment } : {}) };
      return submitted;
    },
    draft(id) {
      return drafts.get(id);
    },
  };
}
