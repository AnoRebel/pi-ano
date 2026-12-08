export interface Request {
  tool: string;
  input: Record<string, unknown>;
  cwd: string;
  label?: string;
}
