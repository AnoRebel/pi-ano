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

export interface FormResult {
  status: "submitted" | "cancelled";
  answers: Record<string, FormAnswer>;
  unanswered: string[];
  skipped: string[];
  comment?: string;
}
