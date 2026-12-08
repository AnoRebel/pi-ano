import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import helpers from './helpers.js';
import feedback from './feedback.js';

export default async function pringledIntegration(pi: ExtensionAPI): Promise<void> {
  helpers(pi);
  feedback(pi);
}
