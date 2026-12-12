import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import helpers from './helpers.js';
import feedback from './feedback.js';

export default async function pringledIntegration(pi: ExtensionAPI): Promise<void> {
  // The browser review add-on's rows live on the Helpers tab beside the helper opt-ins.
  helpers(pi, feedback(pi));
}
