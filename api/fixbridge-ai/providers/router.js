/**
 * Config-driven AI Provider Router & Failover Chain.
 * Currently defaults to Google Gemini (`gemini`), while keeping OpenRouter,
 * Anthropic Claude, OpenAI, Experiential Labs, and Fixera Engine intact and switchable via env.
 */

import { geminiAdapter, canaryCheck as geminiCanaryCheck, getGeminiFallbackModels } from './gemini.js';
import {
  openrouterAdapter,
  openaiAdapter,
  anthropicAdapter,
  explabsAdapter,
  createFixeraEngineProvider,
} from './fallbacks.js';
import { traceSpan } from '../observability/langsmith.js';

const DEFAULT_ORDER = ['gemini', 'openrouter', 'anthropic', 'openai', 'explabs'];

function getAdapters() {
  return {
    gemini: geminiAdapter,
    openrouter: openrouterAdapter,
    anthropic: anthropicAdapter,
    openai: openaiAdapter,
    explabs: explabsAdapter,
  };
}

export function resolveAiProvider() {
  const adapters = getAdapters();
  const preferred = String(
    process.env.FIXERA_AI_PROVIDER
    || process.env.AI_PRIMARY_PROVIDER
    || process.env.AI_PROVIDER
    || 'gemini'
  )
    .trim()
    .toLowerCase();

  const configuredIds = [
    ...(DEFAULT_ORDER.includes(preferred) ? [preferred] : []),
    ...DEFAULT_ORDER.filter((id) => id !== preferred),
  ].filter((id) => adapters[id]?.isConfigured());

  let chain = null;
  const externalEngine = createFixeraEngineProvider();
  const engineFallbackEnabled = String(process.env.FIXERA_ENGINE_FALLBACK || 'original').trim().toLowerCase() !== 'none';

  // If external fixera-engine is configured as an auxiliary fallback (not primary), put it last
  if (preferred !== 'fixera-engine' && externalEngine.isConfigured()) {
    chain = {
      provider: 'fixera-engine',
      adapter: externalEngine,
      model: externalEngine.model,
      fallback: null,
    };
  }

  for (const id of configuredIds.reverse()) {
    const adapter = adapters[id];
    chain = {
      provider: id,
      adapter,
      model: adapter.model || null,
      fallback: chain,
    };
  }

  if (preferred === 'fixera-engine') {
    if (externalEngine.isConfigured()) {
      return {
        provider: 'fixera-engine',
        adapter: externalEngine,
        model: externalEngine.model,
        fallback: engineFallbackEnabled ? chain : null,
      };
    }
    console.warn('[fixbridge-ai] FIXERA_AI_PROVIDER=fixera-engine requested but FIXERA_ENGINE_URL / FIXERA_ENGINE_SECRET are unset.');
  }

  return chain;
}

export function isAiConfigured() {
  return Boolean(resolveAiProvider());
}

export function getAiStatus() {
  const resolved = resolveAiProvider();
  const fallbackProviders = [];
  let next = resolved?.fallback || null;
  while (next) {
    fallbackProviders.push({ provider: next.provider, model: next.model });
    next = next.fallback;
  }
  return {
    configured: Boolean(resolved),
    provider: resolved?.provider || null,
    model: resolved?.model || null,
    fallbackProvider: resolved?.fallback?.provider || null,
    fallbackModel: resolved?.fallback?.model || null,
    fallbackProviders,
  };
}

export function listFixaProviders() {
  const runtime = getAiStatus();
  const adapters = [geminiAdapter, openrouterAdapter, anthropicAdapter, openaiAdapter, explabsAdapter];
  const rows = adapters.map((adapter) => {
    const fallback = runtime.fallbackProviders.find((entry) => entry.provider === adapter.id);
    const status = adapter.id === runtime.provider
      ? 'connected'
      : fallback || adapter.id === runtime.fallbackProvider
        ? 'fallback_configured'
        : 'not_configured';
    return {
      id: adapter.id,
      name: adapter.name,
      status,
      defaultModel: adapter.id === runtime.provider ? runtime.model : fallback?.model || adapter.model || null,
      models: adapter.models,
      supportsVision: Boolean(adapter.supportsVision),
      supportsVideo: false,
      supportsStructuredOutput: Boolean(adapter.supportsStructuredOutput),
      supportsEmbeddings: Boolean(adapter.supportsEmbeddings),
      secretStorage: 'server',
    };
  });

  const external = createFixeraEngineProvider();
  rows.push({
    id: 'fixera-engine',
    name: 'Fixera Engine (External)',
    status: external.isConfigured() ? (runtime.provider === 'fixera-engine' ? 'connected' : 'fallback_configured') : 'not_configured',
    defaultModel: external.model,
    models: [external.model],
    supportsVision: true,
    supportsVideo: false,
    supportsStructuredOutput: true,
    secretStorage: 'server',
    note: 'Optional external inference endpoint (Ollama/vLLM) via FIXERA_ENGINE_URL.',
  });

  return rows;
}

export async function runWithProviderFailover({
  messages = [],
  temperature = 0.2,
  maxTokens = 4096,
  json = false,
  timeoutMs = 45000,
  promptVersion = 'fixbridge-ai-v2',
  requiresVision = false,
  signal,
  onAttemptValidate,
} = {}) {
  const root = resolveAiProvider();
  if (!root) {
    return {
      ok: false,
      text: null,
      provider: null,
      model: null,
      code: 'no_provider_configured',
      providerAttempts: [],
      latencyMs: 0,
    };
  }

  const attempts = [];
  let current = root;
  let lastCode = 'provider_error';
  let lastModel = null;
  let lastProvider = null;

  while (current) {
    if (requiresVision && current.adapter?.supportsVision === false) {
      attempts.push({
        provider: current.provider,
        model: current.model || null,
        requestId: null,
        promptVersion,
        timestamp: new Date().toISOString(),
        latencyMs: 0,
        success: false,
        failureCode: 'vision_unsupported',
      });
      current = current.fallback;
      continue;
    }

    const startedAtIso = new Date().toISOString();
    const res = await traceSpan(
      current.provider === "gemini" ? "AI model call (Gemini, with backup models)" : `AI model call (${current.provider})`,
      async () => current.adapter.analyze({
        messages,
        temperature,
        maxTokens,
        json,
        timeoutMs,
        signal,
      }),
      {
        // Gemini records each model attempt as its own LLM run (real model + tokens), so this is a
        // container there; other providers are traced here as the LLM run.
        runType: current.provider === 'gemini' ? 'chain' : 'llm',
        tags: [current.provider, requiresVision ? 'vision' : 'text'],
        metadata: { provider: current.provider, model: current.model || null, json: Boolean(json) },
        inputs: { messages, temperature, maxTokens, json },
        getInvocationParams: () => ({
          ls_provider: current.provider,
          ls_model_name: current.model || undefined,
          ls_temperature: temperature,
          ls_max_tokens: maxTokens,
        }),
      }
    );

    lastProvider = current.provider;
    lastModel = res?.model || current.model || null;

    if (res?.ok && res?.text) {
      let validation = { ok: true };
      if (typeof onAttemptValidate === 'function') {
        validation = await onAttemptValidate(res, current);
      }

      if (validation?.ok) {
        attempts.push({
          provider: current.provider,
          model: lastModel,
          requestId: res.requestId || null,
          promptVersion,
          timestamp: startedAtIso,
          latencyMs: Number(res.latencyMs || 0),
          success: true,
          failureCode: null,
          usage: res.usage || null,
        });
        return {
          ok: true,
          text: res.text,
          parsed: validation.parsed ?? null,
          provider: current.provider,
          model: lastModel,
          requestId: res.requestId || null,
          latencyMs: attempts.reduce((sum, a) => sum + Number(a.latencyMs || 0), 0),
          usage: res.usage || null,
          providerAttempts: attempts,
          code: 'ok',
        };
      }

      lastCode = validation?.code || 'invalid_json';
    } else {
      lastCode = res?.code || 'provider_failed';
    }

    attempts.push({
      provider: current.provider,
      model: lastModel,
      requestId: res?.requestId || null,
      promptVersion,
      timestamp: startedAtIso,
      latencyMs: Number(res?.latencyMs || 0),
      success: false,
      failureCode: lastCode,
    });

    if (current.fallback) {
      console.warn('[fixbridge-ai] Provider failed; failing over', {
        failed: current.provider,
        next: current.fallback.provider,
        code: lastCode,
      });
    }
    current = current.fallback;
  }

  return {
    ok: false,
    text: null,
    provider: lastProvider,
    model: lastModel,
    code: lastCode,
    providerAttempts: attempts,
    latencyMs: attempts.reduce((sum, a) => sum + Number(a.latencyMs || 0), 0),
  };
}

const RETIRED_CODES = new Set(['provider_http_404', 'provider_http_410']);

/**
 * Model-lifecycle canary (guide §5 cross-cutting): sends one tiny real request to EVERY
 * configured model — primary, each fallback, and the embedding model — so a retired or
 * misconfigured model is caught before homeowners hit it. A key being set is not enough.
 */
export async function runCanaryChecks({ timeoutMs = 20000 } = {}) {
  const checks = [];
  const primary = resolveAiProvider()?.provider || null;

  checks.push({ ...(await geminiCanaryCheck()), role: primary === 'gemini' ? 'primary' : 'fallback', kind: 'chat' });
  // Same-provider backup models (GEMINI_FALLBACK_MODELS) are checked one by one as well.
  if (geminiAdapter.isConfigured()) {
    for (const m of getGeminiFallbackModels()) checks.push({ ...(await geminiCanaryCheck(m)), role: 'fallback', kind: 'chat' });
  }

  for (const adapter of [openrouterAdapter, anthropicAdapter, openaiAdapter, explabsAdapter]) {
    if (!adapter.isConfigured()) continue;
    const started = Date.now();
    let res;
    try {
      res = await adapter.analyze({
        messages: [{ role: 'user', content: 'Reply with {"ok":true}' }],
        temperature: 0,
        maxTokens: 64,
        json: true,
        timeoutMs,
      });
    } catch (err) {
      res = { ok: false, code: err?.code || 'provider_exception' };
    }
    checks.push({
      ok: Boolean(res?.ok),
      provider: adapter.provider || adapter.id,
      model: res?.model || adapter.model || null,
      code: res?.ok ? 'ok' : res?.code || 'provider_failed',
      latencyMs: Date.now() - started,
      deprecatedOrMissing: RETIRED_CODES.has(res?.code),
      role: primary === (adapter.provider || adapter.id) ? 'primary' : 'fallback',
      kind: 'chat',
    });
  }

  if (geminiAdapter.isConfigured()) {
    const started = Date.now();
    const vec = await geminiAdapter.embedText('canary', { taskType: 'RETRIEVAL_QUERY' }).catch(() => null);
    checks.push({
      ok: Array.isArray(vec),
      provider: 'gemini',
      model: process.env.GEMINI_EMBEDDING_MODEL || 'gemini-embedding-001',
      code: Array.isArray(vec) ? 'ok' : 'embedding_failed',
      latencyMs: Date.now() - started,
      deprecatedOrMissing: false,
      role: 'embedding',
      kind: 'embedding',
    });
  }

  const configured = checks.filter((c) => c.code !== 'not_connected');
  return {
    ok: configured.length > 0 && configured.every((c) => c.ok),
    primaryOk: configured.some((c) => c.role === 'primary' && c.ok),
    checks,
    checkedAt: new Date().toISOString(),
  };
}
