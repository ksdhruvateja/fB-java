import { randomUUID } from 'node:crypto';
import { EMBEDDING_DIM } from '../schema.js';
import { getVertexAuthHeaders, getVertexAuthMode, isVertexMode, isVertexReady, vertexModelUrl } from './vertexAuth.js';
import { traceSpan } from '../observability/langsmith.js';

const GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/models';

export function readGeminiApiKey() {
  const key = String(
    process.env.GEMINI_API_KEY ||
    process.env.GOOGLE_API_KEY ||
    process.env.GOOGLE_CLOUD_API_KEY ||
    ''
  ).trim();
  if (!key || key === 'YOUR_GEMINI_API_KEY') return '';
  return key;
}

/** Config-driven Gemini model ID; defaults to active gemini-3.6-flash (never hardcoded to deprecated 2.5). */
export function getGeminiChatModel() {
  return String(process.env.GEMINI_MODEL || 'gemini-3.6-flash').trim();
}

export function getGeminiEmbeddingModel() {
  return String(process.env.GEMINI_EMBEDDING_MODEL || 'gemini-embedding-001').trim();
}

export function isGeminiReady() {
  return isVertexMode() ? isVertexReady() : Boolean(readGeminiApiKey());
}

/** 'vertex' or 'ai_studio' — which Google endpoint Gemini calls go to. */
export function getGeminiBackend() {
  return isVertexMode() ? 'vertex' : 'ai_studio';
}

/** Resolves URL + auth headers for one Gemini model method on the active backend. */
async function geminiTransport(model, method) {
  if (isVertexMode()) {
    if (!isVertexReady()) throw new Error('PROVIDER_NOT_CONFIGURED');
    return { url: vertexModelUrl(model, method), headers: await getVertexAuthHeaders() };
  }
  const apiKey = readGeminiApiKey();
  if (!apiKey) throw new Error('PROVIDER_NOT_CONFIGURED');
  return { url: `${GEMINI_BASE_URL}/${encodeURIComponent(model)}:${method}`, headers: { 'x-goog-api-key': apiKey } };
}

function mediaPart(item) {
  const rawUrl = item?.type === 'image_url'
    ? item.image_url?.url
    : item?.type === 'file_url'
      ? item.file_url?.url
      : null;
  const match = typeof rawUrl === 'string' ? rawUrl.match(/^data:([^;,]+);base64,(.+)$/i) : null;
  const mimeType = String(match?.[1] || item?.mimeType || item?.mime || '').toLowerCase();
  const data = match?.[2] || item?.data || item?.base64 || null;
  if (!mimeType || !data) return null;
  if (!mimeType.startsWith('image/') && mimeType !== 'application/pdf') return null;
  return { inlineData: { mimeType, data } };
}

function contentParts(content) {
  if (typeof content === 'string') return [{ text: content }];
  if (!Array.isArray(content)) return [{ text: String(content || '') }];
  return content
    .map((item) => {
      if (typeof item === 'string') return { text: item };
      if (item?.type === 'text') return { text: String(item.text || '') };
      return mediaPart(item);
    })
    .filter(Boolean);
}

function normalizeMessages(messages) {
  let systemText = '';
  const contents = [];
  for (const message of messages) {
    if (message?.role === 'system') {
      systemText = [systemText, ...contentParts(message.content).map((p) => p.text || '')]
        .filter(Boolean)
        .join('\n\n');
      continue;
    }
    const parts = contentParts(message?.content);
    if (!parts.length) continue;
    contents.push({ role: message?.role === 'assistant' ? 'model' : 'user', parts });
  }
  return { systemText, contents };
}

/** One model, with retries on "busy" (429 / 503). Wrapped by createCompletion below. */
/**
 * Hard upper bound for one model attempt. The AbortController below covers the HTTP call, but a
 * stall anywhere else (sign-in token, DNS, body read) could otherwise wait for Node's 300 s
 * network timeout. Whatever hangs, the attempt ends at its time limit and the next model is tried.
 */
async function createCompletionOnce(options = {}) {
  const limit = Number(options.timeoutMs) > 0
    ? Number(options.timeoutMs)
    : Number(process.env.GEMINI_TIMEOUT_MS || process.env.AI_FETCH_TIMEOUT_MS || 45000);
  const hardStop = new AbortController();
  let timer;
  const deadline = new Promise((resolve) => {
    timer = setTimeout(() => {
      hardStop.abort();
      resolve({
        ok: false,
        provider: 'gemini',
        model: options.model || getGeminiChatModel(),
        code: 'provider_timeout',
        requestId: null,
        latencyMs: limit + 500,
      });
    }, limit + 500);
  });
  const signal = options.signal ? AbortSignal.any([options.signal, hardStop.signal]) : hardStop.signal;
  try {
    return await Promise.race([createCompletionAttempt({ ...options, signal }), deadline]);
  } finally {
    clearTimeout(timer);
  }
}

async function createCompletionAttempt({
  messages = [],
  temperature = 0.2,
  maxTokens = 4096,
  responseFormat,
  model,
  signal,
  timeoutMs,
  maxRetries: maxRetriesOverride,
} = {}) {
  const selectedModel = model || getGeminiChatModel();
  const requestId = randomUUID();
  const startedAt = Date.now();
  const effectiveTimeout = Number(timeoutMs) > 0
    ? Number(timeoutMs)
    : Number(process.env.GEMINI_TIMEOUT_MS || process.env.AI_FETCH_TIMEOUT_MS || 45000);
  const minTokens = Number(process.env.GEMINI_MIN_OUTPUT_TOKENS || 16384);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), effectiveTimeout);
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener('abort', () => controller.abort(), { once: true });
  }

  try {
    const transport = await geminiTransport(selectedModel, 'generateContent');
    const { systemText, contents } = normalizeMessages(messages);
    const body = {
      contents,
      generationConfig: {
        temperature,
        maxOutputTokens: Math.max(Number(maxTokens) || 0, minTokens),
        ...(responseFormat?.type === 'json_object' ? { responseMimeType: 'application/json' } : {}),
      },
      ...(systemText ? { systemInstruction: { parts: [{ text: systemText }] } } : {}),
    };

    // Rate limits (429) and brief overloads (503) are retried on the same model with truncated
    // exponential backoff + jitter (Google's guidance for Vertex 429s), within the time budget.
    const maxRetries = Number(maxRetriesOverride ?? process.env.GEMINI_RATE_LIMIT_RETRIES ?? 3);
    let response;
    let payload;
    for (let attempt = 0; ; attempt += 1) {
      response = await fetch(transport.url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          ...transport.headers,
          'x-client-request-id': requestId,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      payload = await response.json().catch(() => ({}));
      if (!(response.status === 429 || response.status === 503) || attempt >= maxRetries) break;
      const retryAfter = Number(response.headers?.get?.('retry-after')) * 1000;
      const waitMs = Math.min(Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : 2000 * 2 ** attempt + Math.random() * 1000, 15000);
      if (Date.now() - startedAt + waitMs > effectiveTimeout - 5000) break;
      await new Promise((r) => setTimeout(r, waitMs));
    }
    if (!response.ok) {
      if (process.env.FIXERA_DEBUG_PROVIDER_ERRORS === 'true') {
        console.warn('[gemini] HTTP', response.status, getGeminiBackend(), payload?.error?.message || '');
      }
      throw new Error(`PROVIDER_HTTP_${response.status}`);
    }
    const candidate = payload?.candidates?.[0];
    if (candidate?.finishReason === 'MAX_TOKENS') throw new Error('MAX_TOKENS');
    const text = (candidate?.content?.parts || [])
      .map((part) => (part?.thought ? '' : part?.text || ''))
      .filter(Boolean)
      .join('\n');
    if (!text.trim()) throw new Error('EMPTY_RESPONSE_BODY');

    return {
      ok: true,
      provider: 'gemini',
      backend: getGeminiBackend(),
      model: payload?.modelVersion || selectedModel,
      status: response.status,
      code: 'ok',
      text,
      message: { role: 'assistant', content: text },
      usage: payload?.usageMetadata || null,
      // LangSmith reads token counts from usage_metadata.
      usage_metadata: payload?.usageMetadata ? {
        input_tokens: Number(payload.usageMetadata.promptTokenCount || 0),
        output_tokens: Number(payload.usageMetadata.candidatesTokenCount || 0) + Number(payload.usageMetadata.thoughtsTokenCount || 0),
        total_tokens: Number(payload.usageMetadata.totalTokenCount || 0),
      } : undefined,
      requestId,
      latencyMs: Date.now() - startedAt,
    };
  } catch (error) {
    const isTimeout = error?.name === 'AbortError' || error?.name === 'TimeoutError';
    // Network-level failures (connection reset, socket closed, DNS) arrive as "fetch failed" with
    // the real reason in error.cause. Keep it so LangSmith and the logs show what happened.
    const detail = String(error?.cause?.code || error?.cause?.message || error?.message || '').slice(0, 160);
    const isNetwork = !isTimeout && (error?.message === 'fetch failed' || /ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|UND_ERR|socket|terminated|other side closed/i.test(detail));
    if (!isTimeout) console.warn('[gemini] request failed', { model: selectedModel, detail });
    return {
      ok: false,
      provider: 'gemini',
      model: selectedModel,
      detail,
      code: isTimeout
        ? 'provider_timeout'
        : isNetwork
          ? 'provider_network_error'
        : error?.message === 'PROVIDER_NOT_CONFIGURED'
          ? 'provider_not_configured'
          : error?.message?.startsWith('VERTEX_AUTH_')
            ? 'provider_auth_failed'
          : error?.message === 'MAX_TOKENS'
            ? 'provider_max_tokens'
            : error?.message?.startsWith('PROVIDER_HTTP_')
              ? error.message.toLowerCase()
              : 'provider_exception',
      requestId,
      latencyMs: Date.now() - startedAt,
    };
  } finally {
    clearTimeout(timer);
  }
}

/*
 * Vertex shared capacity ("Resource exhausted", 429) is managed per model, so when the primary
 * model is busy another Gemini model on the same Vertex project usually is not. Two safeguards:
 *  1. A small request queue (GEMINI_MAX_CONCURRENT, default 4) so bursts do not trigger 429s.
 *  2. Same-provider model fallback (GEMINI_FALLBACK_MODELS, comma list, e.g.
 *     "gemini-3.8-flash,gemini-3.5-flash") on 429 / 503 / 404 — all vision-capable Gemini models,
 *     so a photo assessment is never downgraded to a text-only model.
 * An explicit `model` argument (canary, tests) uses only that model.
 */
let activeRequests = 0;
const waitingRequests = [];
async function withRequestSlot(fn) {
  const limit = Math.max(1, Number(process.env.GEMINI_MAX_CONCURRENT || 4));
  if (activeRequests >= limit) await new Promise((resolve) => waitingRequests.push(resolve));
  activeRequests += 1;
  try {
    return await fn();
  } finally {
    activeRequests -= 1;
    waitingRequests.shift()?.();
  }
}

export function getGeminiFallbackModels() {
  return String(process.env.GEMINI_FALLBACK_MODELS || '')
    .split(',')
    .map((m) => m.trim())
    .filter((m) => m && m !== getGeminiChatModel());
}

const SWITCH_MODEL_CODES = new Set(['provider_http_429', 'provider_http_503', 'provider_http_404', 'provider_http_500', 'provider_timeout', 'provider_network_error']);

export async function createCompletion(options = {}) {
  const startedAt = Date.now();
  const budget = Number(options.timeoutMs) > 0
    ? Number(options.timeoutMs)
    : Number(process.env.GEMINI_TIMEOUT_MS || process.env.AI_FETCH_TIMEOUT_MS || 45000);
  const chain = options.model ? [options.model] : [getGeminiChatModel(), ...getGeminiFallbackModels()];
  const tried = [];
  let last = null;
  for (let i = 0; i < chain.length; i += 1) {
    const remaining = budget - (Date.now() - startedAt);
    if (i > 0 && remaining < 8000) break; // not enough time left for another model
    const isLast = i === chain.length - 1;
    const attemptModel = chain[i];
    last = await withRequestSlot(() => traceSpan(`gemini · ${attemptModel}`, () => createCompletionOnce({
      ...options,
      model: attemptModel,
      // The main model gets 70% of the time (a full photo diagnosis takes ~50–60 s); a backup gets
      // half of what is left; the last model gets the rest. One slow model cannot use the whole budget.
      timeoutMs: isLast ? remaining : Math.min(remaining, Math.max(15000, Math.floor(remaining * (i === 0 ? 0.7 : 0.5)))),
      // With backups available, move on sooner; on the last model, retry longer.
      maxRetries: isLast ? Number(process.env.GEMINI_RATE_LIMIT_RETRIES ?? 3) : Number(process.env.GEMINI_RETRIES_BEFORE_FALLBACK ?? 1),
    }), {
      runType: 'llm',
      tags: ['gemini', getGeminiBackend(), i === 0 ? 'primary-model' : 'backup-model'],
      metadata: { model: attemptModel, attempt: i + 1, backup: i > 0 },
      inputs: { messages: options.messages },
      getInvocationParams: () => ({ ls_provider: 'google_vertexai', ls_model_name: attemptModel, ls_temperature: options.temperature ?? 0.2, ls_max_tokens: options.maxTokens }),
    }));
    tried.push({ model: chain[i], code: last.code });
    if (last.ok || !SWITCH_MODEL_CODES.has(last.code)) break;
    if (!isLast) console.warn(`[gemini] ${chain[i]} unavailable (${last.code}); trying ${chain[i + 1]}`);
  }
  return {
    ...last,
    latencyMs: Date.now() - startedAt,
    ...(tried.length > 1 ? { modelAttempts: tried, fallbackFrom: tried[0].model } : {}),
  };
}

export async function analyze({ messages = [], temperature = 0.2, maxTokens = 4096, json = false, model, signal, timeoutMs } = {}) {
  return createCompletion({
    messages,
    temperature,
    maxTokens,
    model,
    responseFormat: json ? { type: 'json_object' } : undefined,
    signal,
    timeoutMs,
  });
}

/** Generates dense vector embeddings via Gemini Embeddings API (default 768-dim). */
/** Vertex embeddings use :predict with one instance per request for gemini-embedding models. */
async function vertexEmbedOne(text, { retries, ...opts }) {
  return withEmbeddingRetry(() => vertexEmbedOnce(text, opts), { label: 'vertex passage', maxRetries: retries });
}

async function vertexEmbedOnce(text, { taskType, title, dimensions, signal, timeoutMs }) {
  const model = getGeminiEmbeddingModel();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener('abort', () => controller.abort(), { once: true });
  }
  try {
    const { url, headers } = await geminiTransport(model, 'predict');
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify({
        instances: [{
          content: String(text || '').trim().slice(0, 8000) || ' ',
          task_type: taskType,
          ...(title && taskType === 'RETRIEVAL_DOCUMENT' ? { title: String(title).slice(0, 200) } : {}),
        }],
        parameters: { outputDimensionality: dimensions, autoTruncate: true },
      }),
      signal: controller.signal,
    });
    if (!response.ok) return { retry: isRetryableStatus(response.status), value: null, status: response.status };
    const data = await response.json().catch(() => null);
    const values = data?.predictions?.[0]?.embeddings?.values;
    if (!Array.isArray(values) || values.length !== dimensions) return { retry: false, value: null, status: 'invalid_response' };
    return { retry: false, value: values.map((v) => Number(v) || 0) };
  } catch (err) {
    return { retry: !signal?.aborted, value: null, status: err?.message?.startsWith('VERTEX_AUTH_') ? err.message : (err?.name || 'network') };
  } finally {
    clearTimeout(timer);
  }
}

export async function embedText(text, { taskType = 'RETRIEVAL_DOCUMENT', title, dimensions = EMBEDDING_DIM, signal } = {}) {
  const clean = String(text || '').trim();
  if (isVertexMode()) {
    if (!clean || !isVertexReady()) return null;
    // Search-time embedding: one quick retry only, so a homeowner is not kept waiting; if it still
    // fails, search continues with keyword matching (and hybridSearch reports that).
    return vertexEmbedOne(clean, {
      taskType, title, dimensions, signal,
      timeoutMs: Number(process.env.GEMINI_EMBEDDING_TIMEOUT_MS || 15000),
      retries: Number(process.env.GEMINI_QUERY_EMBEDDING_RETRIES ?? 1),
    });
  }
  const apiKey = readGeminiApiKey();
  if (!apiKey || !clean) return null;

  const model = getGeminiEmbeddingModel();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Number(process.env.GEMINI_EMBEDDING_TIMEOUT_MS || 15000));
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener('abort', () => controller.abort(), { once: true });
  }

  const body = {
    model: `models/${model}`,
    content: { parts: [{ text: clean.slice(0, 8000) }] },
    taskType,
    outputDimensionality: dimensions,
    ...(title && taskType === 'RETRIEVAL_DOCUMENT' ? { title: String(title).slice(0, 200) } : {}),
  };
  try {
    return await withEmbeddingRetry(async () => {
      try {
        const response = await fetch(`${GEMINI_BASE_URL}/${encodeURIComponent(model)}:embedContent`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey,
          },
          body: JSON.stringify(body),
          signal: controller.signal,
        });
        if (!response.ok) return { retry: isRetryableStatus(response.status), value: null, status: response.status };
        const data = await response.json().catch(() => null);
        const values = data?.embedding?.values;
        if (!Array.isArray(values) || values.length !== dimensions) return { retry: false, value: null, status: 'invalid_response' };
        return { retry: false, value: values.map((v) => Number(v) || 0) };
      } catch (err) {
        return { retry: !controller.signal.aborted, value: null, status: err?.name || 'network' };
      }
    }, { label: 'query', maxRetries: Number(process.env.GEMINI_QUERY_EMBEDDING_RETRIES ?? 1) });
  } finally {
    clearTimeout(timer);
  }
}

export async function embedBatch(texts = [], { taskType = 'RETRIEVAL_DOCUMENT', dimensions = EMBEDDING_DIM, signal } = {}) {
  if (isVertexMode()) {
    if (!isVertexReady() || !Array.isArray(texts) || !texts.length) return (texts || []).map(() => null);
    const out = [];
    for (let i = 0; i < texts.length; i += 5) {
      const slice = texts.slice(i, i + 5);
      out.push(...await Promise.all(slice.map((t) => vertexEmbedOne(t, {
        taskType, dimensions, signal, timeoutMs: Number(process.env.GEMINI_EMBEDDING_TIMEOUT_MS || 25000),
      }))));
    }
    return out;
  }
  const apiKey = readGeminiApiKey();
  if (!apiKey || !Array.isArray(texts) || !texts.length) return texts.map(() => null);

  const model = getGeminiEmbeddingModel();
  const out = [];
  for (let i = 0; i < texts.length; i += 25) {
    const slice = texts.slice(i, i + 25);
    const requests = slice.map((text) => ({
      model: `models/${model}`,
      content: { parts: [{ text: String(text || '').trim().slice(0, 8000) || ' ' }] },
      taskType,
      outputDimensionality: dimensions,
    }));
    const vectors = await withEmbeddingRetry(async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), Number(process.env.GEMINI_EMBEDDING_TIMEOUT_MS || 25000));
      try {
        const response = await fetch(`${GEMINI_BASE_URL}/${encodeURIComponent(model)}:batchEmbedContents`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey,
          },
          body: JSON.stringify({ requests }),
          signal: signal || controller.signal,
        });
        if (!response.ok) return { retry: isRetryableStatus(response.status), value: null, status: response.status };
        const data = await response.json().catch(() => null);
        const embeddings = Array.isArray(data?.embeddings) ? data.embeddings : [];
        return {
          retry: false,
          value: slice.map((_, j) => {
            const vals = embeddings[j]?.values;
            return Array.isArray(vals) && vals.length === dimensions ? vals.map((v) => Number(v) || 0) : null;
          }),
        };
      } catch (err) {
        // A caller-cancelled request is not retried; timeouts and network drops are.
        return { retry: !signal?.aborted, value: null, status: err?.name || 'network' };
      } finally {
        clearTimeout(timer);
      }
    }, { label: `batch of ${slice.length}` });
    out.push(...(vectors || slice.map(() => null)));
  }
  return out;
}

const isRetryableStatus = (status) => status === 429 || status === 408 || status >= 500;

/**
 * Embedding calls are retried on rate limits (429), server errors and network drops with
 * exponential backoff + jitter. Bulk uploads hit Gemini's per-minute quota; without retries those
 * passages were saved with no embedding and silently dropped out of vector search.
 * `attempt` returns { retry, value, status }. Returns the value, or null after the last attempt.
 */
async function withEmbeddingRetry(attempt, { label = 'request', maxRetries: override } = {}) {
  const maxRetries = Math.max(0, Number(override ?? process.env.GEMINI_EMBEDDING_RETRIES ?? 4));
  let last;
  for (let i = 0; i <= maxRetries; i += 1) {
    last = await attempt();
    if (last.value || !last.retry) break;
    if (i < maxRetries) {
      const waitMs = Math.min(1000 * 2 ** i + Math.random() * 500, 20000);
      await new Promise((r) => setTimeout(r, waitMs));
    }
  }
  if (!last?.value) console.warn(`[gemini] embedding ${label} failed`, { status: last?.status ?? 'invalid_response' });
  return last?.value || null;
}

/** Optional live canary check for configured Gemini model lifecycle monitoring. */
/** Checks ONE specific model (default: the primary) — no fallback, so a retired model is reported. */
export async function canaryCheck(model = getGeminiChatModel()) {
  if (!isGeminiReady()) return { ok: false, provider: 'gemini', model, code: 'not_connected' };
  const res = await createCompletion({
    model,
    messages: [{ role: 'user', content: 'Reply with {"ok":true}' }],
    temperature: 0,
    maxTokens: 64,
    responseFormat: { type: 'json_object' },
    timeoutMs: 10000,
  });
  return {
    ok: res.ok,
    provider: 'gemini',
    backend: getGeminiBackend(),
    model: res.model,
    code: res.code,
    latencyMs: res.latencyMs,
    deprecatedOrMissing: res.code === 'provider_http_404' || res.code === 'provider_http_410',
  };
}

export const geminiAdapter = {
  id: 'gemini',
  provider: 'gemini',
  get name() {
    return isVertexMode() ? 'Google Gemini (Vertex AI)' : 'Google Gemini';
  },
  supportsVision: true,
  supportsPdf: true,
  supportsStructuredOutput: true,
  supportsEmbeddings: true,
  isConfigured: isGeminiReady,
  get model() {
    return getGeminiChatModel();
  },
  get models() {
    return [getGeminiChatModel()];
  },
  createCompletion,
  complete: createCompletion,
  analyze,
  embedText,
  embedBatch,
  canaryCheck,
  healthCheck: async () => ({
    ok: isGeminiReady(),
    provider: 'gemini',
    backend: getGeminiBackend(),
    vertexAuth: getVertexAuthMode(),
    model: getGeminiChatModel(),
    code: isGeminiReady() ? 'configured' : 'not_connected',
  }),
};

