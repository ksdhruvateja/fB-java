/**
 * Canonical FixBridge AI adapter wrappers over the preserved provider modules
 * in `api/fixa/providers/` (OpenRouter, Anthropic Claude, OpenAI, Experiential Labs, Fixera Engine).
 * Ensures zero duplicated HTTP code while keeping every extra provider intact and selectable.
 */

import { openrouterProvider } from '../../fixa/providers/openrouter.js';
import { openaiProvider } from '../../fixa/providers/openai.js';
import { anthropicProvider } from '../../fixa/providers/anthropic.js';
import { explabsProvider, readExplabsKey, EXPLABS_MODEL } from '../../fixa/providers/explabs.js';
import { createFixeraEngineProvider } from '../../fixa/providers/fixera-engine.js';

export const openrouterAdapter = openrouterProvider;
export const openaiAdapter = openaiProvider;
export const anthropicAdapter = anthropicProvider;

export const explabsAdapter = {
  id: 'explabs',
  provider: 'explabs',
  name: explabsProvider.name || 'Experiential Labs',
  supportsVision: Boolean(explabsProvider.supportsVision),
  supportsStructuredOutput: Boolean(explabsProvider.supportsStructuredOutput),
  isConfigured: () => Boolean(readExplabsKey()),
  get model() {
    return EXPLABS_MODEL;
  },
  get models() {
    return explabsProvider.models || [EXPLABS_MODEL];
  },
  createCompletion: (opts) => explabsProvider.complete(opts),
  complete: (opts) => explabsProvider.complete(opts),
  analyze: (opts) => explabsProvider.analyze(opts),
  healthCheck: () => explabsProvider.healthCheck(),
};

export { createFixeraEngineProvider };
