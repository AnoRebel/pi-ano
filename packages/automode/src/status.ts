export const PERMISSION_STATUS_KEY = "permissions";

export type PermissionMode = "strict" | "ask-risk" | "session-allow";

const LABELS: Record<PermissionMode, string> = {
  strict: "Strict",
  "ask-risk": "Ask risky",
  "session-allow": "Allow all (session)",
};

export function modeLabel(mode: PermissionMode): string {
  return LABELS[mode];
}

export interface StatusUi {
  setStatus(key: string, value: string | undefined): void;
}

/** Publishes the live policy label; writing the badge never changes policy. */
export function publishStatus(ui: StatusUi, mode: PermissionMode | undefined): void {
  ui.setStatus(PERMISSION_STATUS_KEY, mode ? modeLabel(mode) : undefined);
}
