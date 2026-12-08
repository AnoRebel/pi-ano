import type { AskQuestion, AskQuestionType, FormAnswer, FormDraft, FormResult, QuestionDraft } from "./types.js";

export interface FormState {
  /** The questions as presented: a `t` toggle changes a question's type here. */
  readonly questions: readonly AskQuestion[];
  choose(id: string, labels: readonly string[], customText?: string): void;
  setCustom(id: string, text: string): void;
  setNote(id: string, note: string): void;
  skip(id: string): void;
  /** Switches a choice question between single and multi; multi to single keeps the first pick. */
  toggleType(id: string): AskQuestionType;
  submit(): FormResult;
  cancel(comment?: string): FormResult;
  /** "Answer later": no answers; the draft stays in `snapshot()`. */
  defer(): FormResult;
  draft(id: string): Readonly<QuestionDraft> | undefined;
  /** Everything typed so far, to journal and restore. */
  snapshot(): FormDraft;
}

/** UI-free form state for one questionnaire. Answers are keyed by question id. */
export function createForm(questions: readonly AskQuestion[], initial?: FormDraft): FormState {
  if (questions.length === 0) throw new Error("a questionnaire needs at least one question");
  const ids = new Set<string>();
  for (const question of questions) {
    if (ids.has(question.id)) throw new Error(`duplicate question id: ${question.id}`);
    ids.add(question.id);
    if (question.type !== "text" && (!question.options || question.options.length === 0)) {
      throw new Error(`question ${question.id} needs at least one option`);
    }
  }

  const drafts = new Map<string, QuestionDraft>();
  const types = new Map<string, AskQuestionType>();
  for (const [id, draft] of Object.entries(initial?.answers ?? {})) {
    if (ids.has(id)) drafts.set(id, { ...draft, values: [...draft.values] });
  }
  for (const [id, type] of Object.entries(initial?.types ?? {})) {
    if (ids.has(id) && (type === "single" || type === "multi")) types.set(id, type);
  }
  let submitted: FormResult | undefined;

  const presented = (): AskQuestion[] =>
    questions.map((entry) => (types.has(entry.id) ? { ...entry, type: types.get(entry.id) as AskQuestionType } : entry));

  const question = (id: string): AskQuestion => {
    const found = presented().find((entry) => entry.id === id);
    if (!found) throw new Error(`unknown question: ${id}`);
    return found;
  };

  const update = (id: string, patch: Partial<QuestionDraft>): void => {
    question(id);
    if (submitted) throw new Error("questionnaire already submitted");
    drafts.set(id, { ...(drafts.get(id) ?? { values: [] }), ...patch });
  };

  const skippedIds = (): string[] => questions.filter((entry) => drafts.get(entry.id)?.skipped).map((entry) => entry.id);

  const finish = (result: FormResult): FormResult => {
    if (submitted) throw new Error("questionnaire already submitted");
    submitted = result;
    return result;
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
    get questions() {
      return presented();
    },
    choose(id, labels, customText) {
      const entry = question(id);
      if (entry.type === "text") throw new Error(`question ${id} is free text; use setCustom`);
      const allowed = new Set((entry.options ?? []).map((option) => option.label));
      for (const label of labels) {
        if (!allowed.has(label)) throw new Error(`option ${label} is not on question ${id}`);
      }
      const draft: QuestionDraft = { values: [...labels] };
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
    toggleType(id) {
      const entry = question(id);
      if (entry.type === "text") return "text";
      const next: AskQuestionType = entry.type === "single" ? "multi" : "single";
      const original = questions.find((candidate) => candidate.id === id)?.type;
      if (next === original) types.delete(id);
      else types.set(id, next);
      const values = drafts.get(id)?.values ?? [];
      if (next === "single" && values.length > 1) update(id, { values: values.slice(0, 1) });
      return next;
    },
    submit() {
      return finish(snapshot());
    },
    cancel(comment) {
      // A cancelled result carries no answers, so every question is unanswered in it.
      const unanswered = questions.map((entry) => entry.id);
      return finish({ status: "cancelled", answers: {}, unanswered, skipped: skippedIds(), ...(comment ? { comment } : {}) });
    },
    defer() {
      return finish({ status: "deferred", answers: {}, unanswered: questions.map((entry) => entry.id), skipped: skippedIds() });
    },
    draft(id) {
      return drafts.get(id);
    },
    snapshot() {
      const answers: Record<string, QuestionDraft> = {};
      for (const [id, draft] of drafts) answers[id] = { ...draft, values: [...draft.values] };
      return types.size > 0 ? { answers, types: Object.fromEntries(types) } : { answers };
    },
  };
}
