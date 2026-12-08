import { loadConfig } from '@anorebel/pi-ano-shared';

export interface SessionDefaultsConfig { env: Record<string, string> }

export function parseSessionDefaults(raw: unknown): SessionDefaultsConfig {
  if (raw === undefined) return { env: {} };
  const env = (raw as { env?: unknown } | null)?.env ?? {};
  if (!env || typeof env !== 'object' || Array.isArray(env) || Object.values(env).some(value => typeof value !== 'string')) {
    throw new Error('session-defaults: env must map names to strings');
  }
  return { env: env as Record<string, string> };
}

// Opt-in env baseline from <agent dir>/pi-ano/session-defaults.json, applied before session_start.
// Never overrides a variable the user already set; a bad config is ignored rather than breaking startup.
export default function sessionDefaults(): void {
  let config: SessionDefaultsConfig;
  try { config = loadConfig('session-defaults', parseSessionDefaults); } catch { return; }
  for (const [key, value] of Object.entries(config.env)) process.env[key] ??= value;
}
