export interface AskOption {
  label: string;
  description?: string;
  preview?: string;
}

export type AskQuestionType = "single" | "multi" | "text";

export interface AskQuestion {
  id: string;
  prompt: string;
  type: AskQuestionType;
  options?: AskOption[];
  fallback?: string | string[];
  label?: string;
  header?: string;
}

export interface FormAnswer {
  values: string[];
  labels: string[];
  customText?: string;
  note?: string;
}

export interface QuestionDraft {
  values: string[];
  customText?: string;
  note?: string;
  skipped?: boolean;
}

/** An open form's progress: answers so far and any single/multi toggles. */
export interface FormDraft {
  answers: Record<string, QuestionDraft>;
  types?: Record<string, AskQuestionType>;
}

export interface FormResult {
  /** `deferred`: the user chose "answer later"; the form waits in the queue. */
  status: "submitted" | "cancelled" | "deferred";
  answers: Record<string, FormAnswer>;
  unanswered: string[];
  skipped: string[];
  comment?: string;
}
