/**
 * Fixa OpenRouter Provider Connection Adapter
 * Supports switching via FIXERA_AI_PROVIDER=openrouter or automatic failover.
 * Reads API keys & model dynamically from process.env so runtime changes take effect immediately.
 */
import { randomUUID } from 'node:crypto';

const OPENROUTER_BASE_URL = 'https://openrouter.ai/api/v1';

function readRawKey() {
  return String(process.env.OPENROUTER_API_KEY || '').trim();
}

function readOpenRouterModel() {
  return String(process.env.OPENROUTER_MODEL || 'openrouter/free').trim();
}

function readTimeoutMs(override) {
  if (Number(override) > 0) return Number(override);
  return Number(process.env.OPENROUTER_TIMEOUT_MS || process.env.AI_FETCH_TIMEOUT_MS || 35000);
}

function isConfigured() {
  const key = readRawKey();
  return Boolean(key && key !== 'YOUR_OPENROUTER_API_KEY');
}

function readOpenRouterKey() {
  return isConfigured() ? readRawKey() : '';
}

function getHeaders(requestId) {
  return {
    Authorization: `Bearer ${readOpenRouterKey()}`,
    'Content-Type': 'application/json',
    Accept: 'application/json',
    'HTTP-Referer': String(process.env.APP_URL || 'http://localhost:5000').trim(),
    'X-Title': 'FixBridge',
    'x-client-request-id': requestId,
  };
}

function normalizeContent(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((item) => {
      if (!item) return '';
      if (typeof item === 'string') return item;
      if (item.type === 'text') return String(item.text || '');
      return '';
    })
    .filter(Boolean)
    .join('\n');
}

function normalizeMessages(messages = []) {
  return messages.map((message) => {
    if (!message) return { role: 'user', content: '' };
    return {
      role: ['system', 'assistant'].includes(message.role) ? message.role : 'user',
      content:
        typeof message.content === 'string'
          ? message.content
          : Array.isArray(message.content)
            ? message.content
            : normalizeContent(message.content),
    };
  });
}

async function createCompletion({
  messages = [],
  system,
  temperature = 0.2,
  maxTokens = 4096,
  responseFormat,
  signal,
  timeoutMs,
} = {}) {
  const requestId = randomUUID();
  const model = readOpenRouterModel();
  const startedAt = Date.now();
  const limitMs = readTimeoutMs(timeoutMs);

  const normalizedMessages = [];
  if (system) {
    normalizedMessages.push({ role: 'system', content: String(system) });
  }
  normalizedMessages.push(...normalizeMessages(messages));

  const body = {
    model,
    messages: normalizedMessages,
    temperature,
    max_tokens: maxTokens,
    ...(responseFormat ? { response_format: responseFormat } : {}),
  };

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), limitMs);
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener('abort', () => controller.abort(), { once: true });
  }

  try {
    if (!isConfigured()) throw new Error('PROVIDER_NOT_CONFIGURED');

    const response = await fetch(`${OPENROUTER_BASE_URL}/chat/completions`, {
      method: 'POST',
      headers: getHeaders(requestId),
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(`PROVIDER_HTTP_${response.status}`);

    const content = payload?.choices?.[0]?.message?.content;
    const text = typeof content === 'string' ? content : normalizeContent(content);
    if (!text.trim()) throw new Error('EMPTY_RESPONSE_BODY');

    return {
      ok: true,
      provider: 'openrouter',
      model: payload?.model || model,
      status: response.status,
      code: 'ok',
      text,
      message: { role: 'assistant', content: text },
      usage: payload?.usage || null,
      requestId,
      latencyMs: Date.now() - startedAt,
    };
  } catch (error) {
    const isTimeout = error?.name === 'AbortError';
    return {
      ok: false,
      provider: 'openrouter',
      model,
      code: isTimeout
        ? 'provider_timeout'
        : error?.message === 'PROVIDER_NOT_CONFIGURED'
          ? 'provider_not_configured'
          : error?.message?.startsWith('PROVIDER_HTTP_')
            ? error.message.toLowerCase()
            : 'provider_exception',
      requestId,
      latencyMs: Date.now() - startedAt,
    };
  } finally {
    clearTimeout(timeout);
  }
}

async function analyze({ messages = [], temperature = 0.2, maxTokens = 4096, json = false, signal, timeoutMs } = {}) {
  return createCompletion({
    timeoutMs,
    messages,
    temperature,
    maxTokens,
    signal,
    responseFormat: json ? { type: 'json_object' } : undefined,
  });
}

async function healthCheck() {
  return {
    ok: isConfigured(),
    provider: 'openrouter',
    model: readOpenRouterModel(),
    code: isConfigured() ? 'configured' : 'not_connected',
  };
}

const OPENROUTER_MODEL = readOpenRouterModel();

const openrouterProvider = {
  id: 'openrouter',
  provider: 'openrouter',
  name: 'OpenRouter',
  get model() {
    return readOpenRouterModel();
  },
  get models() {
    return [readOpenRouterModel()];
  },
  supportsVision: true,
  supportsStructuredOutput: true,
  isConfigured,
  analyze,
  createCompletion,
  complete: createCompletion,
  healthCheck,
};

export {
  OPENROUTER_MODEL,
  isConfigured,
  analyze,
  createCompletion,
  healthCheck,
  openrouterProvider,
  readOpenRouterKey,
};
export default openrouterProvider;
